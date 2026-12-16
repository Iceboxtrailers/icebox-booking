// The inspections of a rental, on the server: start one, keep the checklist as it is filled in, let the phone send each
// photo straight to SharePoint, end it (the handover starts the rental; a return with new damage goes to the owner),
// and file the report, the signature and a copy of the contract in the rental's SharePoint folder.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { logAudit } from "@/lib/audit";
import { DELIVERY_OPTION_LABEL_FR, type AdminRole, type DeliveryOption } from "@/lib/constants";
import { storagePathOfUrl } from "@/lib/email/attachments";
import { getStorage } from "@/lib/providers/storage";
import { FileStoreError, getFileStore, type FileStore } from "@/lib/providers/sharepoint";
import { checkHandoverDeposit } from "@/lib/reservations/handover";
import {
  MAX_OTHER_PHOTOS,
  PHOTO_ANGLES,
  angleById,
  missingForCompletion,
  newDamages,
  pointById,
  pointsFor,
  type Checklist,
  type InspectionKind,
  type PhotoKind,
  type Readings,
} from "./checklist";
import {
  CONTRACT_SIGNED_FILE,
  CONTRACT_UNSIGNED_FILE,
  angleFileName,
  clientLabel,
  extraFileName,
  insuranceFileName,
  inspectionFolderSegments,
  issueFileName,
  rentalFolderName,
  rentalFolderPath,
  reservationRef,
  reportFileName,
  signatureFileName,
} from "./naming";
import { renderInspectionReport, type ReportPhoto } from "./report-pdf";

export type InspectionAdmin = { id: string; username: string; role: AdminRole };
export type InspectionRecord = Prisma.InspectionGetPayload<{ include: { photos: true } }>;
type PhotoRecord = InspectionRecord["photos"][number];

// A refusal the console shows as it is.
export class InspectionError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "InspectionError";
  }
}

function store(): FileStore {
  const files = getFileStore();
  if (!files) throw new InspectionError("SharePoint n'est pas encore branché : les inspections ne sont pas en service", 503, "sharepoint_off");
  return files;
}

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";
const dayOf = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function asChecklist(value: Prisma.JsonValue): Checklist {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as unknown as Checklist) : {};
}

export function asReadings(value: Prisma.JsonValue): Readings {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as unknown as Readings) : {};
}

async function loadInspection(inspectionId: string): Promise<InspectionRecord> {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    include: { photos: { orderBy: { createdAt: "asc" } } },
  });
  if (!inspection) throw new InspectionError("Inspection introuvable", 404);
  return inspection;
}

async function loadDraft(inspectionId: string): Promise<InspectionRecord> {
  const inspection = await loadInspection(inspectionId);
  if (inspection.status !== "draft") throw new InspectionError("Cette inspection est terminée", 409, "completed");
  return inspection;
}

function otherInspection(reservationId: string, kind: InspectionKind) {
  return prisma.inspection.findUnique({
    where: { reservationId_kind: { reservationId, kind } },
    include: { photos: { orderBy: { createdAt: "asc" } } },
  });
}

// ---- start -------------------------------------------------------------------------------------------------------

// The inspection of this kind for the rental: the one already started (on this phone or another), or a new one. The
// rental's folder is named once, at the handover, and the return reuses it even if the client's name changed since.
export async function startInspection(reservationId: string, kind: InspectionKind, admin: InspectionAdmin): Promise<InspectionRecord> {
  store();
  const existing = await otherInspection(reservationId, kind);
  if (existing) return existing;

  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId }, include: { client: true, trailer: true } });
  if (!reservation) throw new InspectionError("Réservation introuvable", 404);
  if (!reservation.trailer || !reservation.pickupDate) {
    throw new InspectionError("Cette réservation n'a pas encore de remorque ou de dates", 409);
  }
  if (kind === "handover" && reservation.status !== "confirmed") {
    throw new InspectionError(
      reservation.status === "in_progress" ? "La remorque est déjà partie : la location est en cours" : "La remise se fait sur une réservation confirmée",
      409,
    );
  }
  if (kind === "return" && reservation.status !== "in_progress") {
    throw new InspectionError("Le retour se fait sur une location en cours", 409);
  }

  const handover = kind === "return" ? await otherInspection(reservationId, "handover") : null;
  const rentalFolder =
    handover?.rentalFolder ??
    rentalFolderPath(
      reservation.trailer.name,
      rentalFolderName({ pickupDay: dayOf(reservation.pickupDate)!, client: clientLabel(reservation.client), reservationId }),
    );
  try {
    return await prisma.inspection.create({
      data: {
        reservationId,
        kind,
        trailerName: handover?.trailerName ?? reservation.trailer.name,
        trailerSize: reservation.trailer.size,
        rentalFolder,
        startedByAdminId: admin.id,
      },
      include: { photos: true },
    });
  } catch (error) {
    // Started at the same moment on another phone: that one.
    if (isUniqueViolation(error)) {
      const again = await otherInspection(reservationId, kind);
      if (again) return again;
    }
    throw error;
  }
}

// ---- draft -------------------------------------------------------------------------------------------------------

export async function saveDraft(
  inspectionId: string,
  patch: { checklist?: Partial<Checklist>; readings?: Readings; notes?: string | null },
): Promise<InspectionRecord> {
  const inspection = await loadDraft(inspectionId);
  const allowed = new Set(pointsFor(inspection.trailerSize).map((point) => point.id));
  const data: Prisma.InspectionUpdateManyMutationInput = {};
  if (patch.checklist) {
    data.checklist = Object.fromEntries(
      Object.entries(patch.checklist).filter(([id, entry]) => allowed.has(id) && entry),
    ) as Prisma.InputJsonValue;
  }
  if (patch.readings) data.readings = patch.readings as Prisma.InputJsonValue;
  if (patch.notes !== undefined) data.notes = patch.notes?.trim() || null;
  const { count } = await prisma.inspection.updateMany({ where: { id: inspectionId, status: "draft" }, data });
  if (count === 0) throw new InspectionError("Cette inspection est terminée", 409, "completed");
  return loadInspection(inspectionId);
}

// ---- photos ------------------------------------------------------------------------------------------------------

// The inspection's folder in SharePoint, made the first time a photo is sent. The return goes into the library where
// the handover went.
async function ensureFolder(files: FileStore, inspection: InspectionRecord): Promise<string> {
  if (inspection.driveId) return inspection.driveId;
  let driveId: string | null = null;
  if (inspection.kind === "return") driveId = (await otherInspection(inspection.reservationId, "handover"))?.driveId ?? null;
  driveId ??= await files.libraryDriveId();
  await files.ensureFolder(driveId, inspectionFolderSegments(inspection.rentalFolder, inspection.kind as InspectionKind));
  await prisma.inspection.update({ where: { id: inspection.id }, data: { driveId } });
  inspection.driveId = driveId;
  return driveId;
}

export type PhotoUploadRequest = {
  kind: PhotoKind;
  slot: string;
  pointId?: string | null;
  sizeBytes: number;
  takenAt?: string;
};

function fileNameFor(kind: InspectionKind, request: PhotoUploadRequest, seq: number | null): string {
  if (request.kind === "angle") return angleFileName(kind, angleById(request.slot)!);
  if (request.kind === "insurance") return insuranceFileName(kind);
  if (request.kind === "issue") return issueFileName(kind, seq!, pointById(request.pointId!)!.label);
  return extraFileName(kind, seq!);
}

// The phone is about to send a photo: its row (and its file name), and a pre-authenticated SharePoint address to send
// the bytes to. A photo taken again keeps its name, so SharePoint replaces the file.
export async function requestPhotoUpload(
  inspectionId: string,
  request: PhotoUploadRequest,
): Promise<{ photo: PhotoRecord; uploadUrl: string }> {
  const files = store();
  const inspection = await loadDraft(inspectionId);
  const kind = inspection.kind as InspectionKind;

  if (request.kind === "insurance" && kind !== "handover") {
    throw new InspectionError("La preuve d'assurance se photographie à la remise", 400);
  }
  if (request.kind === "issue" && !pointsFor(inspection.trailerSize).some((point) => point.id === request.pointId)) {
    throw new InspectionError("Point de la grille invalide", 400);
  }
  const existing = inspection.photos.find((photo) => photo.slot === request.slot);
  if (existing && existing.kind !== request.kind) throw new InspectionError("Photo invalide", 409);
  if (!existing && request.kind !== "angle" && inspection.photos.filter((photo) => photo.kind !== "angle").length >= MAX_OTHER_PHOTOS) {
    throw new InspectionError(`${MAX_OTHER_PHOTOS} photos au plus en plus des 8 imposées`, 409, "too_many_photos");
  }

  const driveId = await ensureFolder(files, inspection);
  const folder = inspectionFolderSegments(inspection.rentalFolder, kind);
  const takenAt = request.takenAt ? new Date(request.takenAt) : new Date();

  let photo: PhotoRecord | null = null;
  if (existing) {
    photo = await prisma.inspectionPhoto.update({
      where: { id: existing.id },
      data: { status: "uploading", sizeBytes: request.sizeBytes, takenAt, uploadedAt: null },
    });
  } else {
    for (let attempt = 0; !photo; attempt++) {
      const numbered = request.kind === "issue" || request.kind === "extra";
      let seq: number | null = null;
      if (numbered) {
        const taken = await prisma.inspectionPhoto.aggregate({ where: { inspectionId, kind: request.kind }, _max: { seq: true } });
        seq = (taken._max.seq ?? 0) + 1;
      }
      try {
        photo = await prisma.inspectionPhoto.create({
          data: {
            inspectionId,
            kind: request.kind,
            slot: request.slot,
            pointId: request.kind === "issue" ? request.pointId : null,
            seq,
            fileName: fileNameFor(kind, request, seq),
            sizeBytes: request.sizeBytes,
            takenAt,
          },
        });
      } catch (error) {
        // The same photo asked twice at once, or its number taken in the meantime: read again, then try the next number.
        if (!isUniqueViolation(error) || attempt >= 4) throw error;
        photo = await prisma.inspectionPhoto.findUnique({ where: { inspectionId_slot: { inspectionId, slot: request.slot } } });
      }
    }
  }

  let session;
  try {
    session = await files.createUploadSession(driveId, folder, photo.fileName);
  } catch (error) {
    // The folder was removed in SharePoint since: made again.
    if (!(error instanceof FileStoreError) || error.status !== 404) throw error;
    await files.ensureFolder(driveId, folder);
    session = await files.createUploadSession(driveId, folder, photo.fileName);
  }
  return { photo, uploadUrl: session.uploadUrl };
}

// The phone says the last piece went: SharePoint is asked whether the file is there, whole.
export async function confirmPhotoUpload(inspectionId: string, photoId: string): Promise<PhotoRecord> {
  const files = store();
  const inspection = await loadDraft(inspectionId);
  const photo = inspection.photos.find((p) => p.id === photoId);
  if (!photo) throw new InspectionError("Photo introuvable", 404);
  if (!inspection.driveId) throw new InspectionError("SharePoint n'a pas encore reçu cette photo", 409, "not_received");
  const item = await files.getItem(inspection.driveId, [...inspectionFolderSegments(inspection.rentalFolder, inspection.kind as InspectionKind), photo.fileName]);
  if (!item) throw new InspectionError("SharePoint n'a pas encore reçu cette photo", 409, "not_received");
  if (photo.sizeBytes && item.size !== photo.sizeBytes) {
    throw new InspectionError("La photo reçue par SharePoint est incomplète : elle sera renvoyée", 409, "incomplete");
  }
  return prisma.inspectionPhoto.update({
    where: { id: photoId },
    data: { status: "uploaded", driveItemId: item.id, webUrl: item.webUrl, uploadedAt: new Date() },
  });
}

// A close-up or a free photo taken by mistake: removed from SharePoint too. An imposed photo is taken again instead.
export async function removePhoto(inspectionId: string, photoId: string): Promise<void> {
  const files = store();
  const inspection = await loadDraft(inspectionId);
  const photo = inspection.photos.find((p) => p.id === photoId);
  if (!photo) throw new InspectionError("Photo introuvable", 404);
  if (photo.kind === "angle") throw new InspectionError("Une photo imposée se reprend : elle ne se retire pas", 409);
  if (inspection.driveId) {
    try {
      const itemId =
        photo.driveItemId ??
        (await files.getItem(inspection.driveId, [...inspectionFolderSegments(inspection.rentalFolder, inspection.kind as InspectionKind), photo.fileName]))?.id;
      if (itemId) await files.deleteItem(inspection.driveId, itemId);
    } catch (error) {
      console.error("Inspection photo: could not delete the file in SharePoint", photo.fileName, error);
    }
  }
  await prisma.inspectionPhoto.delete({ where: { id: photoId } });
}

// ---- end ---------------------------------------------------------------------------------------------------------

export type CompleteInput = {
  signerName?: string | null;
  signatureImage?: string | null;
  clientReserves?: string | null;
  clientAbsentReason?: string | null;
  waiveDeposit?: boolean;
  acknowledgeDepositExpiry?: boolean;
};

export type CompleteResult = {
  inspection: InspectionRecord;
  filed: boolean;
  filingError: string | null;
  newDamages: { label: string; note: string }[];
};

// "Terminer". Refused while something is missing (the list comes back), or, for the handover, without an active
// deposit hold. The handover starts the rental; the return keeps the hold and tells the owner when there is new damage.
// The files are filed last: a SharePoint failure leaves the inspection ended, marked "to file again".
export async function completeInspection(inspectionId: string, input: CompleteInput, admin: InspectionAdmin): Promise<CompleteResult> {
  store();
  const inspection = await loadDraft(inspectionId);
  const kind = inspection.kind as InspectionKind;
  const reservation = await prisma.reservation.findUnique({
    where: { id: inspection.reservationId },
    include: { client: true, trailer: true },
  });
  if (!reservation) throw new InspectionError("Réservation introuvable", 404);

  const signerName = input.signerName?.trim() || null;
  const signed = Boolean(signerName && input.signatureImage);
  const clientAbsentReason = signed ? null : input.clientAbsentReason?.trim() || null;
  const checklist = asChecklist(inspection.checklist);
  const missing = missingForCompletion({
    kind,
    trailerSize: inspection.trailerSize,
    checklist,
    readings: asReadings(inspection.readings),
    photos: inspection.photos,
    signerName,
    hasSignature: Boolean(input.signatureImage),
    clientAbsentReason,
  });
  if (missing.length) throw new InspectionError("Il reste des éléments à remplir avant de terminer", 400, "incomplete", { missing });

  let waived = false;
  if (kind === "handover") {
    if (reservation.status !== "confirmed") throw new InspectionError("La réservation n'est plus confirmée : la remise ne peut pas se terminer", 409);
    const decision = checkHandoverDeposit(reservation, {
      role: admin.role,
      waiveDeposit: input.waiveDeposit,
      acknowledgeDepositExpiry: input.acknowledgeDepositExpiry,
    });
    if (!decision.ok) throw new InspectionError(decision.error, decision.status, decision.code);
    waived = decision.waived;
  } else if (reservation.status !== "in_progress") {
    throw new InspectionError("La location n'est plus en cours : le retour ne peut pas se terminer", 409);
  }

  const now = new Date();
  // Compare-and-set: a double tap, or a second phone, cannot end it twice.
  const { count } = await prisma.inspection.updateMany({
    where: { id: inspectionId, status: "draft" },
    data: {
      status: "completed",
      completedAt: now,
      completedByAdminId: admin.id,
      signerName: signed ? signerName : null,
      signedAt: signed ? now : null,
      signatureData: signed ? input.signatureImage : null,
      clientReserves: signed ? input.clientReserves?.trim() || null : null,
      clientAbsentReason,
      filingStatus: "pending",
    },
  });
  if (count === 0) throw new InspectionError("Cette inspection est déjà terminée", 409, "completed");

  const actor = { type: "admin" as const, id: admin.id };
  const photoCount = inspection.photos.length;
  let damages: { label: string; note: string }[] = [];

  if (kind === "handover") {
    if (waived) {
      await logAudit({ action: "departure_deposit_waived", reservationId: reservation.id, actor, details: { depositStatus: reservation.depositStatus } });
    }
    await prisma.reservation.updateMany({ where: { id: reservation.id, status: "confirmed" }, data: { status: "in_progress" } });
    await logAudit({
      action: "inspection_handover_completed",
      reservationId: reservation.id,
      actor,
      details: {
        inspectionId,
        photoCount,
        issues: pointsFor(inspection.trailerSize).filter((p) => checklist[p.id]?.state === "issue").map((p) => p.label),
        clientAbsent: !signed,
      },
    });
  } else {
    const handover = await otherInspection(reservation.id, "handover");
    damages = newDamages(handover?.status === "completed" ? asChecklist(handover.checklist) : null, checklist, inspection.trailerSize).map((c) => ({
      label: c.point.label,
      note: c.return?.note ?? "",
    }));
    const summary = damages.length
      ? `Nouveaux dommages : ${damages.map((d) => `${d.label}${d.note ? ` (${d.note})` : ""}`).join(" ; ")}`.slice(0, 2000)
      : null;
    // The decision on the deposit stays on the return's sheet: "issue" means only the owner decides.
    await prisma.returnInspection.upsert({
      where: { reservationId: reservation.id },
      create: { reservationId: reservation.id, status: damages.length ? "issue" : "pending", notes: summary, photoPaths: [] },
      update: { status: damages.length ? "issue" : "pending", notes: summary },
    });
    await logAudit({
      action: "inspection_return_completed",
      reservationId: reservation.id,
      actor,
      details: { inspectionId, photoCount, newDamages: damages.map((d) => d.label) },
    });
    if (damages.length) {
      await logAudit({ action: "inspection_return_damage", reservationId: reservation.id, actor, details: { inspectionId, damages } });
    }
  }

  const filing = await fileInspection(inspectionId);
  if (damages.length) {
    const { notifyReturnDamage } = await import("./notify");
    await notifyReturnDamage(inspectionId);
  }
  return { inspection: await loadInspection(inspectionId), filed: filing.ok, filingError: filing.ok ? null : filing.error, newDamages: damages };
}

// ---- filing ------------------------------------------------------------------------------------------------------

// A smaller copy of a photo for the report. SharePoint makes it a few seconds after the upload: asked again twice,
// then the photo itself.
async function reducedPhoto(files: FileStore, driveId: string, itemId: string): Promise<Uint8Array | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const copy = await files.thumbnail(driveId, itemId, "medium").catch(() => null);
    if (copy) return copy.bytes;
    if (attempt < 2) await wait(1500);
  }
  return files.download(driveId, itemId).catch(() => null);
}

// A few at a time: a return report reads some twenty photos.
async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) out.push(...(await Promise.all(items.slice(i, i + size).map(work))));
  return out;
}

async function buildReport(files: FileStore, inspection: InspectionRecord, signature: Uint8Array | null): Promise<Uint8Array> {
  const kind = inspection.kind as InspectionKind;
  const reservation = await prisma.reservation.findUniqueOrThrow({
    where: { id: inspection.reservationId },
    include: { client: true, trailer: true },
  });
  const inspector = inspection.completedByAdminId
    ? (await prisma.adminUser.findUnique({ where: { id: inspection.completedByAdminId }, select: { username: true } }))?.username
    : null;
  const handoverRecord = kind === "return" ? await otherInspection(reservation.id, "handover") : null;
  const handover = handoverRecord?.status === "completed" ? handoverRecord : null;

  const bytesOf = new Map<string, Uint8Array | null>();
  const wanted = [
    ...inspection.photos.map((photo) => ({ owner: inspection, photo })),
    ...(handover?.photos.filter((photo) => photo.kind === "angle").map((photo) => ({ owner: handover, photo })) ?? []),
  ].filter(({ owner, photo }) => photo.status === "uploaded" && photo.driveItemId && owner.driveId);
  await inBatches(wanted, 4, async ({ owner, photo }) => {
    bytesOf.set(photo.id, await reducedPhoto(files, owner.driveId!, photo.driveItemId!));
  });
  const reportPhoto = (photo: PhotoRecord | undefined, caption: string): ReportPhoto | null =>
    photo ? { caption, bytes: bytesOf.get(photo.id) ?? null } : null;

  const transport =
    reservation.deliveryOption !== "pickup"
      ? `${DELIVERY_OPTION_LABEL_FR[reservation.deliveryOption as DeliveryOption]}${reservation.usageLocation ? ` — ${reservation.usageLocation}` : ""}`
      : DELIVERY_OPTION_LABEL_FR.pickup;

  return renderInspectionReport({
    kind,
    trailer: { name: inspection.trailerName, size: inspection.trailerSize, plate: reservation.trailer?.plate ?? null },
    client: { label: clientLabel(reservation.client), email: reservation.client.email, phone: reservation.client.phone },
    reservation: {
      ref: reservationRef(reservation.id),
      pickupDay: dayOf(reservation.pickupDate),
      returnDay: dayOf(reservation.returnDate),
      transport,
    },
    inspector: inspector ?? "un compte supprimé",
    completedAt: inspection.completedAt ?? new Date(),
    checklist: asChecklist(inspection.checklist),
    readings: asReadings(inspection.readings),
    notes: inspection.notes,
    handover: handover ? { checklist: asChecklist(handover.checklist), readings: asReadings(handover.readings), completedAt: handover.completedAt } : null,
    signature:
      inspection.signerName && inspection.signedAt
        ? { signerName: inspection.signerName, signedAt: inspection.signedAt, image: signature, reserves: inspection.clientReserves }
        : null,
    clientAbsentReason: inspection.clientAbsentReason,
    angles: PHOTO_ANGLES.map((angle) => ({
      angle,
      photo: reportPhoto(
        inspection.photos.find((p) => p.kind === "angle" && p.slot === angle.id),
        `${angle.number}. ${angle.label}`,
      ),
      handoverPhoto: reportPhoto(
        handover?.photos.find((p) => p.kind === "angle" && p.slot === angle.id),
        `${angle.number}. ${angle.label}`,
      ),
    })),
    issuePhotos: inspection.photos
      .filter((p) => p.kind === "issue")
      .map((p) => reportPhoto(p, `Problème ${p.seq} — ${pointById(p.pointId ?? "")?.label ?? ""}`)!),
    insurancePhoto: reportPhoto(inspection.photos.find((p) => p.kind === "insurance"), "Preuve d'assurance"),
    extraPhotos: inspection.photos.filter((p) => p.kind === "extra").map((p) => reportPhoto(p, `Photo libre ${p.seq}`)!),
  });
}

// The contract goes with the rental's files: at the handover, signed or not ("Contrat (non signé).pdf"); at the
// return, the signed copy is added when it came in after the handover.
async function fileContract(files: FileStore, inspection: InspectionRecord, driveId: string): Promise<string | null> {
  const contract = await prisma.contract.findUnique({ where: { reservationId: inspection.reservationId } });
  if (!contract?.pdfUrl) return inspection.contractCopy;
  const signed = contract.signatureStatus === "signed";
  const copies = (await prisma.inspection.findMany({ where: { reservationId: inspection.reservationId }, select: { contractCopy: true } })).map(
    (row) => row.contractCopy,
  );
  if (copies.includes("signed") || (!signed && copies.includes("unsigned"))) return inspection.contractCopy;
  const bytes = await getStorage().read(storagePathOfUrl(contract.pdfUrl));
  await files.uploadFile(driveId, inspection.rentalFolder.split("/"), signed ? CONTRACT_SIGNED_FILE : CONTRACT_UNSIGNED_FILE, bytes, "application/pdf");
  return signed ? "signed" : "unsigned";
}

// Files the signature, the report and the contract of an ended inspection. Done at the end, and again with
// "Réessayer le classement" when SharePoint failed; a failure is written to the journal under "À vérifier".
export async function fileInspection(inspectionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const files = store();
  const inspection = await loadInspection(inspectionId);
  if (inspection.status !== "completed") throw new InspectionError("L'inspection n'est pas terminée", 409);
  const kind = inspection.kind as InspectionKind;
  try {
    const driveId = await ensureFolder(files, inspection);
    const folder = inspectionFolderSegments(inspection.rentalFolder, kind);

    let signature: Uint8Array | null = null;
    if (inspection.signatureData) {
      signature = new Uint8Array(Buffer.from(inspection.signatureData.slice(inspection.signatureData.indexOf(",") + 1), "base64"));
      if (!inspection.signatureItemId) {
        const item = await files.uploadFile(driveId, folder, signatureFileName(kind), signature, "image/png");
        await prisma.inspection.update({ where: { id: inspectionId }, data: { signatureItemId: item.id } });
      }
    } else if (inspection.signatureItemId) {
      signature = await files.download(driveId, inspection.signatureItemId).catch(() => null);
    }

    const report = await buildReport(files, inspection, signature);
    const reportItem = await files.uploadFile(driveId, folder, reportFileName(kind), report, "application/pdf");
    const contractCopy = await fileContract(files, inspection, driveId);

    // Everything is in SharePoint now: the signature image no longer waits here.
    await prisma.inspection.update({
      where: { id: inspectionId },
      data: { reportItemId: reportItem.id, reportUrl: reportItem.webUrl, contractCopy, filingStatus: "filed", filingError: null, signatureData: null },
    });
    return { ok: true };
  } catch (error) {
    console.error("Inspection filing failed", inspectionId, error);
    const message = (error instanceof Error ? error.message : "Erreur inconnue").slice(0, 300);
    await prisma.inspection.update({ where: { id: inspectionId }, data: { filingStatus: "failed", filingError: message } });
    await logAudit({
      action: "inspection_filing_failed",
      reservationId: inspection.reservationId,
      actor: { type: "system" },
      details: { inspectionId, kind, message },
    });
    return { ok: false, error: message };
  }
}

// The report as it is in SharePoint (to show it in the console or attach it to an e-mail), or null.
export async function reportBytes(inspectionId: string): Promise<Uint8Array | null> {
  const inspection = await loadInspection(inspectionId);
  const files = getFileStore();
  if (!files || !inspection.reportItemId || !inspection.driveId) return null;
  return files.download(inspection.driveId, inspection.reportItemId);
}

export { loadInspection, otherInspection };
