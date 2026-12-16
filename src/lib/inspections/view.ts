// What the console shows of the inspections: the list of handovers and returns to do, and one inspection with its
// rental, its photos (as addresses of their smaller copies) and, for a return, the handover to compare with.
import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { addDays, quebecDay } from "@/lib/dates";
import { DELIVERY_OPTION_LABEL_FR, type DeliveryOption } from "@/lib/constants";
import { asChecklist, asReadings, InspectionError, type InspectionRecord } from "./service";
import { decisionDeadline } from "./notify";
import { clientLabel, reservationRef } from "./naming";
import type { InspectionKind } from "./checklist";

export type { FlowView, InspectionView, PhotoView } from "./view-types";
import type { FlowView, InspectionView, PhotoView } from "./view-types";

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);
const day = (date: Date | null | undefined) => (date ? date.toISOString().slice(0, 10) : null);

export function photoView(photo: InspectionRecord["photos"][number]): PhotoView {
  const version = photo.uploadedAt ? photo.uploadedAt.getTime() : 0;
  const ready = photo.status === "uploaded" && photo.driveItemId;
  return {
    id: photo.id,
    kind: photo.kind,
    slot: photo.slot,
    pointId: photo.pointId,
    seq: photo.seq,
    fileName: photo.fileName,
    status: photo.status,
    small: ready ? `/api/admin/inspection-photos/${photo.id}?taille=petite&v=${version}` : null,
    large: ready ? `/api/admin/inspection-photos/${photo.id}?taille=grande&v=${version}` : null,
    webUrl: photo.webUrl,
  };
}

async function usernames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  if (!wanted.length) return new Map();
  const rows = await prisma.adminUser.findMany({ where: { id: { in: wanted } }, select: { id: true, username: true } });
  return new Map(rows.map((row) => [row.id, row.username]));
}

export function inspectionView(inspection: InspectionRecord, names: Map<string, string>): InspectionView {
  return {
    id: inspection.id,
    kind: inspection.kind as InspectionKind,
    status: inspection.status,
    trailerName: inspection.trailerName,
    trailerSize: inspection.trailerSize,
    rentalFolder: inspection.rentalFolder,
    checklist: asChecklist(inspection.checklist),
    readings: asReadings(inspection.readings),
    notes: inspection.notes,
    signerName: inspection.signerName,
    signedAt: iso(inspection.signedAt),
    clientReserves: inspection.clientReserves,
    clientAbsentReason: inspection.clientAbsentReason,
    completedAt: iso(inspection.completedAt),
    completedBy: inspection.completedByAdminId ? (names.get(inspection.completedByAdminId) ?? "Compte supprimé") : null,
    filingStatus: inspection.filingStatus,
    filingError: inspection.filingError,
    hasReport: Boolean(inspection.reportItemId),
    reportWebUrl: inspection.reportUrl,
    contractCopy: inspection.contractCopy,
    claim:
      inspection.claimSentAt && inspection.claimAmountCents !== null
        ? {
            amountCents: inspection.claimAmountCents,
            details: inspection.claimDetails ?? "",
            sentAt: inspection.claimSentAt.toISOString(),
            observationsUntil: iso(inspection.observationsUntil),
          }
        : null,
    clientNotifiedAt: iso(inspection.clientNotifiedAt),
    photos: inspection.photos.map(photoView),
  };
}

export async function flowView(inspectionId: string): Promise<FlowView> {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    include: {
      photos: { orderBy: { createdAt: "asc" } },
      reservation: { include: { client: true, contract: { select: { pdfUrl: true, signatureStatus: true } }, returnInspection: true } },
    },
  });
  if (!inspection) throw new InspectionError("Inspection introuvable", 404);
  const reservation = inspection.reservation;
  const handover =
    inspection.kind === "return"
      ? await prisma.inspection.findUnique({
          where: { reservationId_kind: { reservationId: reservation.id, kind: "handover" } },
          include: { photos: { orderBy: { createdAt: "asc" } } },
        })
      : null;
  const names = await usernames([inspection.completedByAdminId, handover?.completedByAdminId ?? null]);
  const transport =
    reservation.deliveryOption !== "pickup"
      ? `${DELIVERY_OPTION_LABEL_FR[reservation.deliveryOption as DeliveryOption]}${reservation.usageLocation ? ` — ${reservation.usageLocation}` : ""}`
      : DELIVERY_OPTION_LABEL_FR.pickup;
  const decision =
    inspection.kind === "return" && reservation.returnInspection
      ? {
          status: reservation.returnInspection.status,
          deadline: inspection.completedAt ? decisionDeadline(inspection.completedAt).toISOString() : null,
        }
      : null;
  return {
    inspection: inspectionView(inspection, names),
    handover: handover ? inspectionView(handover, names) : null,
    reservation: {
      id: reservation.id,
      ref: reservationRef(reservation.id),
      status: reservation.status,
      clientLabel: clientLabel(reservation.client),
      clientName: `${reservation.client.firstName} ${reservation.client.lastName}`.trim(),
      clientEmail: reservation.client.email,
      clientPhone: reservation.client.phone,
      pickupDay: day(reservation.pickupDate),
      returnDay: day(reservation.returnDate),
      pickupTime: reservation.pickupTime,
      returnTime: reservation.returnTime,
      transport,
      hasContract: Boolean(reservation.contract?.pdfUrl),
      contractSigned: reservation.contract?.signatureStatus === "signed",
      depositStatus: reservation.depositStatus,
      depositAmount: reservation.depositAmount,
      depositExpiresAt: iso(reservation.depositExpiresAt),
    },
    decision,
  };
}

// ---- the list ----------------------------------------------------------------------------------------------------

export type BoardRow = {
  reservationId: string;
  ref: string;
  trailer: string;
  client: string;
  pickupDay: string | null;
  returnDay: string | null;
  pickupTime: string | null;
  returnTime: string | null;
  transport: string;
  status: string;
  handover: { id: string; status: string; filingStatus: string } | null;
  return: { id: string; status: string; filingStatus: string; completedAt: string | null } | null;
  // The decision on the deposit once the return is inspected.
  decision: { status: string; deadline: string | null } | null;
};

export type InspectionsBoard = { today: string; handovers: BoardRow[]; returns: BoardRow[]; ongoing: BoardRow[] };

const boardInclude = {
  client: { select: { firstName: true, lastName: true, company: true } },
  trailer: { select: { name: true, size: true } },
  inspections: { select: { id: true, kind: true, status: true, filingStatus: true, completedAt: true } },
  returnInspection: { select: { status: true } },
} satisfies Prisma.ReservationInclude;

type BoardReservation = Prisma.ReservationGetPayload<{ include: typeof boardInclude }>;

function boardRow(r: BoardReservation): BoardRow {
  const handover = r.inspections.find((i) => i.kind === "handover");
  const ret = r.inspections.find((i) => i.kind === "return");
  return {
    reservationId: r.id,
    ref: reservationRef(r.id),
    trailer: r.trailer ? `${r.trailer.name} (${r.trailer.size})` : "—",
    client: clientLabel(r.client),
    pickupDay: day(r.pickupDate),
    returnDay: day(r.returnDate),
    pickupTime: r.pickupTime,
    returnTime: r.returnTime,
    transport: DELIVERY_OPTION_LABEL_FR[r.deliveryOption as DeliveryOption] ?? r.deliveryOption,
    status: r.status,
    handover: handover ? { id: handover.id, status: handover.status, filingStatus: handover.filingStatus } : null,
    return: ret ? { id: ret.id, status: ret.status, filingStatus: ret.filingStatus, completedAt: iso(ret.completedAt) } : null,
    decision:
      ret?.status === "completed" && r.returnInspection
        ? { status: r.returnInspection.status, deadline: ret.completedAt ? decisionDeadline(ret.completedAt).toISOString() : null }
        : null,
  };
}

// The handovers due today and tomorrow (and late ones), the returns due today and tomorrow (and late ones, and the
// returns inspected that wait for the decision on the deposit), then the other rentals under way.
export async function inspectionsBoard(today: string = quebecDay()): Promise<InspectionsBoard> {
  const afterTomorrow = new Date(`${addDays(today, 2)}T00:00:00Z`);
  const [handovers, running] = await Promise.all([
    prisma.reservation.findMany({
      where: { status: "confirmed", trailerId: { not: null }, pickupDate: { lt: afterTomorrow } },
      include: boardInclude,
      orderBy: [{ pickupDate: "asc" }, { pickupTime: "asc" }],
      take: 100,
    }),
    prisma.reservation.findMany({
      where: { status: "in_progress", trailerId: { not: null } },
      include: boardInclude,
      orderBy: [{ returnDate: "asc" }, { returnTime: "asc" }],
      take: 200,
    }),
  ]);
  const rows = running.map(boardRow);
  const due = (row: BoardRow) =>
    (row.returnDay !== null && row.returnDay < addDays(today, 2)) || row.return !== null;
  return {
    today,
    handovers: handovers.map(boardRow),
    returns: rows.filter(due),
    ongoing: rows.filter((row) => !due(row)),
  };
}
