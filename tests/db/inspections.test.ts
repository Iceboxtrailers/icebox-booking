// The inspections of a rental, end to end on a real database and the simulated SharePoint: the handover starts the
// rental and files its report and the contract; the return finds the new damage, keeps the hold for the owner, tells
// info@, and the claim goes to the client with the report before any charge (article 7).
import { prisma, setupDatabase, makeBooking, makeTrailer, mail, at } from "./harness";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { getLocalFileStore } from "@/lib/providers/sharepoint";
import { getStorage } from "@/lib/providers/storage";
import { PHOTO_ANGLES, pointsFor, type Checklist } from "@/lib/inspections/checklist";
import {
  InspectionError,
  completeInspection,
  confirmPhotoUpload,
  fileInspection,
  removePhoto,
  requestPhotoUpload,
  saveDraft,
  startInspection,
  type InspectionAdmin,
} from "@/lib/inspections/service";
import { sendDepositClaim, sendReturnResult } from "@/lib/inspections/notify";

setupDatabase();

let simulation = "";
before(async () => {
  simulation = await mkdtemp(path.join(tmpdir(), "inspections-sharepoint-"));
  process.env.SHAREPOINT_PROVIDER = "local";
  process.env.SHAREPOINT_SIMULATION_DIR = simulation;
  process.env.SHAREPOINT_LIBRARY = "TEST_Remorques";
});
after(async () => {
  await rm(simulation, { recursive: true, force: true });
});

// A 1 x 1 PNG stands for a photo.
const PHOTO = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));
const SIGNATURE = `data:image/png;base64,${Buffer.from(PHOTO).toString("base64")}`;

async function makeAdmin(role: "owner" | "employee", username: string): Promise<InspectionAdmin> {
  const row = await prisma.adminUser.create({ data: { username, passwordHash: "not-a-real-hash", role } });
  return { id: row.id, username: row.username, role };
}

// A confirmed rental of a 6x12, its deposit held until after the return, its signed contract in the storage.
async function rental() {
  const trailer = await makeTrailer({ name: "Remorque 3", size: "6x12" });
  const booking = await makeBooking({
    trailer,
    start: "2099-06-10",
    end: "2099-06-14",
    status: "confirmed",
    pdfUrl: null,
    over: { depositStatus: "authorized", depositAmount: 100_000, depositExpiresAt: at("2099-06-20") },
  });
  await prisma.client.update({ where: { id: booking.clientId }, data: { company: "Traiteur Exemple inc." } });
  const contractPath = `contracts/${booking.id}.pdf`;
  const contract = await PDFDocument.create();
  contract.addPage();
  await getStorage().save(contractPath, Buffer.from(await contract.save()), "application/pdf");
  await prisma.contract.update({ where: { reservationId: booking.id }, data: { pdfUrl: `/api/files/${contractPath}` } });
  return booking;
}

// What the phone does for one photo: ask for the address, send the bytes there in pieces, then confirm.
async function sendPhoto(inspectionId: string, request: { kind: "angle" | "issue" | "insurance" | "extra"; slot: string; pointId?: string }) {
  const { photo, uploadUrl } = await requestPhotoUpload(inspectionId, { ...request, sizeBytes: PHOTO.byteLength });
  const token = new URL(uploadUrl, "http://localhost").searchParams.get("jeton")!;
  const store = getLocalFileStore()!;
  const half = Math.floor(PHOTO.byteLength / 2);
  assert.equal((await store.receiveChunk(token, `bytes 0-${half - 1}/${PHOTO.byteLength}`, PHOTO.subarray(0, half))).status, 202);
  assert.equal((await store.receiveChunk(token, `bytes ${half}-${PHOTO.byteLength - 1}/${PHOTO.byteLength}`, PHOTO.subarray(half))).status, 201);
  const confirmed = await confirmPhotoUpload(inspectionId, photo.id);
  assert.equal(confirmed.status, "uploaded");
  return confirmed;
}

const allOk = (size: string): Checklist => Object.fromEntries(pointsFor(size).map((p) => [p.id, { state: "ok" as const }]));
const actions = async (reservationId: string) =>
  (await prisma.auditLog.findMany({ where: { reservationId }, orderBy: { createdAt: "asc" } })).map((a) => a.action);

async function doneHandover(booking: { id: string }, admin: InspectionAdmin, checklist: Checklist) {
  const inspection = await startInspection(booking.id, "handover", admin);
  for (const angle of PHOTO_ANGLES) await sendPhoto(inspection.id, { kind: "angle", slot: angle.id });
  await sendPhoto(inspection.id, { kind: "insurance", slot: "assurance" });
  for (const [pointId, entry] of Object.entries(checklist)) {
    if (entry.state === "issue") await sendPhoto(inspection.id, { kind: "issue", slot: `x-${pointId}01`, pointId });
  }
  await saveDraft(inspection.id, {
    checklist,
    readings: { setpointC: 2, temperatureC: 3, productsKind: "refrigerated", products: "Plats cuisinés", instructionsGiven: true },
  });
  return completeInspection(inspection.id, { signerName: "Marie Tremblay", signatureImage: SIGNATURE, clientReserves: null }, admin);
}

describe("the handover inspection", () => {
  it("starts the rental, and files the photos, the signature, the report and the contract in SharePoint", async () => {
    const booking = await rental();
    const employee = await makeAdmin("employee", "emile");
    const result = await doneHandover(booking, employee, { ...allOk("6x12"), carrosserie: { state: "issue", note: "Égratignure sous la porte" } });

    assert.equal(result.filed, true, result.filingError ?? "");
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).status, "in_progress");
    const inspection = await prisma.inspection.findUniqueOrThrow({ where: { id: result.inspection.id } });
    assert.equal(inspection.status, "completed");
    assert.equal(inspection.filingStatus, "filed");
    assert.equal(inspection.contractCopy, "signed");
    assert.equal(inspection.signatureData, null, "the signature waits no longer once it is in SharePoint");
    assert.equal(inspection.completedByAdminId, employee.id);

    const folder = `Remorque 3/2099-06-10 Traiteur Exemple inc. (${booking.id.slice(-6).toUpperCase()})`;
    const files = (await getLocalFileStore()!.listFiles()).filter((f) => f.startsWith(`${folder}/`));
    assert.deepEqual(files, [
      `${folder}/Contrat signé.pdf`,
      `${folder}/Remise/Rapport de remise.pdf`,
      `${folder}/Remise/Remise 01 Avant.jpg`,
      `${folder}/Remise/Remise 02 Côté gauche.jpg`,
      `${folder}/Remise/Remise 03 Arrière.jpg`,
      `${folder}/Remise/Remise 04 Côté droit.jpg`,
      `${folder}/Remise/Remise 05 Intérieur.jpg`,
      `${folder}/Remise/Remise 06 Groupe frigorifique.jpg`,
      `${folder}/Remise/Remise 07 Attelage.jpg`,
      `${folder}/Remise/Remise 08 Pneus.jpg`,
      `${folder}/Remise/Remise Preuve d'assurance.jpg`,
      `${folder}/Remise/Remise Problème 1 - Carrosserie.jpg`,
      `${folder}/Remise/Remise Signature du client.png`,
    ]);
    const reportItem = await getLocalFileStore()!.getItem("local", [...folder.split("/"), "Remise", "Rapport de remise.pdf"]);
    assert.ok((await PDFDocument.load(await getLocalFileStore()!.download("local", reportItem!.id))).getPageCount() >= 3);
    assert.deepEqual(await actions(booking.id), ["inspection_handover_completed"]);
  });

  it("refuses to end while something is missing, and says what", async () => {
    const booking = await rental();
    const employee = await makeAdmin("employee", "emile");
    const inspection = await startInspection(booking.id, "handover", employee);
    await sendPhoto(inspection.id, { kind: "angle", slot: "avant" });
    await assert.rejects(completeInspection(inspection.id, {}, employee), (error: unknown) => {
      assert.ok(error instanceof InspectionError);
      assert.equal(error.code, "incomplete");
      const missing = (error.details?.missing ?? []) as { message: string }[];
      assert.ok(missing.some((m) => m.message === "Photo 2 « Côté gauche » à prendre"));
      assert.ok(missing.some((m) => m.message === "Consigne (°C) à inscrire"));
      return true;
    });
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).status, "confirmed");
  });

  it("keeps the trailer when the deposit is not held, like the booking sheet", async () => {
    const booking = await rental();
    await prisma.reservation.update({ where: { id: booking.id }, data: { depositStatus: "card_on_file" } });
    const employee = await makeAdmin("employee", "emile");
    await assert.rejects(doneHandover(booking, employee, allOk("6x12")), (error: unknown) => error instanceof InspectionError && error.code === "deposit_required");
    const inspection = await prisma.inspection.findFirstOrThrow({ where: { reservationId: booking.id } });
    assert.equal(inspection.status, "draft", "still open, to end once the hold is placed");
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).status, "confirmed");
  });

  it("is one per rental: a second phone gets the one already started", async () => {
    const booking = await rental();
    const [a, b] = await Promise.all([
      startInspection(booking.id, "handover", await makeAdmin("employee", "emile")),
      startInspection(booking.id, "handover", await makeAdmin("owner", "fred")),
    ]);
    assert.equal(a.id, b.id);
  });

  it("numbers close-ups taken at the same moment, and removes one taken by mistake", async () => {
    const booking = await rental();
    const employee = await makeAdmin("employee", "emile");
    const inspection = await startInspection(booking.id, "handover", employee);
    const asked = await Promise.all(
      ["x-aaaaaa", "x-bbbbbb", "x-cccccc"].map((slot) => requestPhotoUpload(inspection.id, { kind: "issue", slot, pointId: "portes", sizeBytes: 10 })),
    );
    assert.deepEqual(asked.map((a) => a.photo.seq).sort(), [1, 2, 3]);
    await removePhoto(inspection.id, asked[0].photo.id);
    assert.equal(await prisma.inspectionPhoto.count({ where: { inspectionId: inspection.id } }), 2);
    const insurance = await requestPhotoUpload(inspection.id, { kind: "insurance", slot: "assurance", sizeBytes: 10 });
    assert.equal(insurance.photo.fileName, "Remise Preuve d'assurance.jpg");
  });

  it("is refused before the booking is confirmed", async () => {
    const booking = await rental();
    await prisma.reservation.update({ where: { id: booking.id }, data: { status: "pending" } });
    await assert.rejects(startInspection(booking.id, "handover", await makeAdmin("owner", "fred")), /réservation confirmée/);
  });
});

describe("the return inspection", () => {
  async function returned(damage: boolean) {
    const booking = await rental();
    const employee = await makeAdmin("employee", "emile");
    const owner = await makeAdmin("owner", "fred");
    await doneHandover(booking, employee, { ...allOk("6x12"), carrosserie: { state: "issue", note: "Égratignure sous la porte" } });
    mail.reset();

    const inspection = await startInspection(booking.id, "return", employee);
    await assert.rejects(requestPhotoUpload(inspection.id, { kind: "insurance", slot: "assurance", sizeBytes: 10 }), /à la remise/);
    for (const angle of PHOTO_ANGLES) await sendPhoto(inspection.id, { kind: "angle", slot: angle.id });
    // Already there at the handover: photographed again all the same, to show it did not grow.
    const checklist: Checklist = { ...allOk("6x12"), carrosserie: { state: "issue", note: "Égratignure sous la porte" } };
    await sendPhoto(inspection.id, { kind: "issue", slot: "x-carro01", pointId: "carrosserie" });
    if (damage) {
      checklist.portes = { state: "issue", note: "Poignée arrachée" };
      await sendPhoto(inspection.id, { kind: "issue", slot: "x-portes01", pointId: "portes" });
    }
    await saveDraft(inspection.id, { checklist, readings: { temperatureC: 4 } });
    const result = await completeInspection(inspection.id, {}, employee);
    return { booking, employee, owner, inspection, result };
  }

  it("goes into the rental's folder, beside the handover", async () => {
    const { booking, result } = await returned(false);
    assert.equal(result.filed, true, result.filingError ?? "");
    assert.deepEqual(result.newDamages, []);
    const folder = `Remorque 3/2099-06-10 Traiteur Exemple inc. (${booking.id.slice(-6).toUpperCase()})`;
    const files = (await getLocalFileStore()!.listFiles()).filter((f) => f.startsWith(`${folder}/`));
    assert.ok(files.includes(`${folder}/Retour/Rapport de retour.pdf`));
    assert.ok(files.includes(`${folder}/Retour/Retour 08 Pneus.jpg`));
    assert.equal(files.filter((f) => f.endsWith("Contrat signé.pdf")).length, 1, "the contract is filed once");
    assert.equal((await prisma.returnInspection.findUniqueOrThrow({ where: { reservationId: booking.id } })).status, "pending");
    assert.equal(mail.delivered().length, 0, "no new damage: nobody is alerted");
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).status, "in_progress", "the decision on the deposit ends the rental");
  });

  it("finds the new damage, keeps the hold for the owner and tells info@", async () => {
    const { booking, result } = await returned(true);
    assert.deepEqual(result.newDamages, [{ label: "Portes et joints", note: "Poignée arrachée" }]);
    const sheet = await prisma.returnInspection.findUniqueOrThrow({ where: { reservationId: booking.id } });
    assert.equal(sheet.status, "issue");
    assert.match(sheet.notes ?? "", /Portes et joints \(Poignée arrachée\)/);
    assert.doesNotMatch(sheet.notes ?? "", /Carrosserie/, "damage noted at the handover is not new");
    const [notice] = mail.to("info@iceboxtrailers.ca");
    assert.ok(notice, "info@ is told");
    assert.match(notice.html, /Poignée arrachée/);
    const log = await actions(booking.id);
    assert.ok(log.includes("inspection_return_completed") && log.includes("inspection_return_damage"));
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).depositStatus, "authorized");
  });

  it("sends the client the claim with the report, and gives 2 working days to answer", async () => {
    const { booking, owner, inspection } = await returned(true);
    mail.reset();
    await assert.rejects(sendDepositClaim(inspection.id, { amountCents: 150_000, details: "Trop" }, owner), /dépasse la retenue/);
    const claim = await sendDepositClaim(inspection.id, { amountCents: 25_000, details: "Poignée : pièce 85 $, pose 165 $" }, owner);
    const [message] = mail.to(booking.client.email);
    assert.ok(message, "the client gets the breakdown");
    assert.match(message.html, /250\.00 \$/, "written like the site's other e-mails");
    assert.match(message.html, /Poignée arrachée/);
    assert.deepEqual(message.attachments.map((a) => a.filename), [`Rapport-de-retour-IceBox-${booking.id.slice(-6).toUpperCase()}.pdf`]);
    const row = await prisma.inspection.findUniqueOrThrow({ where: { id: inspection.id } });
    assert.equal(row.claimAmountCents, 25_000);
    assert.equal(row.observationsUntil?.toISOString(), claim.observationsUntil.toISOString());
    assert.ok(claim.observationsUntil.getTime() - Date.now() > 24 * 3600 * 1000, "at least the next working day");
    assert.ok((await actions(booking.id)).includes("deposit_claim_sent"));
  });

  it("sends the result with the report once the return is accepted", async () => {
    const { booking, employee } = await returned(false);
    mail.reset();
    await sendReturnResult(booking.id, { type: "admin", id: employee.id }, true);
    const [message] = mail.to(booking.client.email);
    assert.ok(message);
    assert.match(message.html, /libér/);
    assert.equal(message.attachments.length, 1);
    assert.ok((await actions(booking.id)).includes("inspection_result_emailed"));
  });

  it("is refused before the trailer left", async () => {
    const booking = await rental();
    await assert.rejects(startInspection(booking.id, "return", await makeAdmin("employee", "emile")), /location en cours/);
  });
});

describe("filing again", () => {
  it("marks an inspection not filed, writes it to the journal, and files it on the next try", async () => {
    const booking = await rental();
    const employee = await makeAdmin("employee", "emile");
    // The contract is missing from the storage: filing fails after the report.
    await prisma.contract.update({ where: { reservationId: booking.id }, data: { pdfUrl: "/api/files/contracts/missing.pdf" } });
    const result = await doneHandover(booking, employee, allOk("6x12"));
    assert.equal(result.filed, false);
    const failed = await prisma.inspection.findUniqueOrThrow({ where: { id: result.inspection.id } });
    assert.equal(failed.filingStatus, "failed");
    assert.ok(failed.signatureData, "the signature is kept until it is filed");
    assert.ok((await actions(booking.id)).includes("inspection_filing_failed"));
    assert.equal((await prisma.reservation.findUniqueOrThrow({ where: { id: booking.id } })).status, "in_progress", "the trailer left all the same");

    await prisma.contract.update({ where: { reservationId: booking.id }, data: { pdfUrl: `/api/files/contracts/${booking.id}.pdf` } });
    assert.deepEqual(await fileInspection(result.inspection.id), { ok: true });
    const filed = await prisma.inspection.findUniqueOrThrow({ where: { id: result.inspection.id } });
    assert.equal(filed.filingStatus, "filed");
    assert.equal(filed.signatureData, null);
  });
});
