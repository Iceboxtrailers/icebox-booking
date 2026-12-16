// The messages of the return, as article 7 of the contract sets them: the team is told of new damage (the hold stays,
// the owner decides); the client gets the result of the inspection with the report, and before any charge on the
// deposit, the photos, the report and the breakdown, with 2 working days to answer.
import { prisma } from "@/lib/prisma";
import { logAudit, type AuditActor } from "@/lib/audit";
import { fmt, quebecDay } from "@/lib/dates";
import { getMailer, sendInternalNotice } from "@/lib/email";
import { depositClaimEmail, internalReturnDamageEmail, returnResultEmail } from "@/lib/email/templates";
import type { EmailAttachment } from "@/lib/email/types";
import { siteUrl } from "@/lib/site";
import { workingDaysDeadline } from "./business-days";
import { newDamages, type InspectionKind } from "./checklist";
import { clientLabel, reservationRef } from "./naming";
import { whenInQuebec } from "./report-pdf";
import { InspectionError, asChecklist, loadInspection, otherInspection, reportBytes, type InspectionAdmin } from "./service";

// Article 7: the result of the inspection within 2 working days of the return.
export const RESULT_DELAY_WORKING_DAYS = 2;
// Article 7: the client's time to present observations on a claim before the deposit is charged.
export const OBSERVATION_WORKING_DAYS = 2;

export function decisionDeadline(returnCompletedAt: Date): Date {
  return workingDaysDeadline(RESULT_DELAY_WORKING_DAYS, returnCompletedAt);
}

// "16 décembre 2026 à 23 h 59"
export const deadlineText = (date: Date) => whenInQuebec(date);

async function reportAttachment(inspectionId: string, kind: InspectionKind, ref: string): Promise<EmailAttachment | null> {
  try {
    const bytes = await reportBytes(inspectionId);
    if (!bytes) return null;
    return {
      filename: `${kind === "handover" ? "Rapport-de-remise" : "Rapport-de-retour"}-IceBox-${ref}.pdf`,
      content: Buffer.from(bytes),
      contentType: "application/pdf",
    };
  } catch (error) {
    console.error("Inspection report could not be read for the e-mail", inspectionId, error);
    return null;
  }
}

// To info@ (and the copies): a return with new damage. Best effort: the journal already says it.
export async function notifyReturnDamage(inspectionId: string): Promise<void> {
  try {
    const inspection = await loadInspection(inspectionId);
    const reservation = await prisma.reservation.findUniqueOrThrow({ where: { id: inspection.reservationId }, include: { client: true } });
    const handover = await otherInspection(reservation.id, "handover");
    const damages = newDamages(handover?.status === "completed" ? asChecklist(handover.checklist) : null, asChecklist(inspection.checklist), inspection.trailerSize);
    const inspector = inspection.completedByAdminId
      ? (await prisma.adminUser.findUnique({ where: { id: inspection.completedByAdminId }, select: { username: true } }))?.username
      : null;
    const completedAt = inspection.completedAt ?? new Date();
    const { subject, html } = internalReturnDamageEmail({
      trailerName: inspection.trailerName,
      clientLabel: clientLabel(reservation.client),
      reference: reservationRef(reservation.id),
      inspectedOn: whenInQuebec(completedAt),
      inspector: inspector ?? "—",
      damages: damages.map((d) => ({ label: d.point.label, note: d.return?.note ?? "" })),
      decideBy: deadlineText(decisionDeadline(completedAt)),
      adminUrl: `${siteUrl()}/dashboard/inspections/${inspection.id}`,
    });
    await sendInternalNotice({ subject, html });
  } catch (error) {
    console.error("Internal notice of a damaged return failed", inspectionId, error);
  }
}

async function returnInspectionOf(reservationId: string) {
  const inspection = await prisma.inspection.findUnique({ where: { reservationId_kind: { reservationId, kind: "return" } } });
  return inspection?.status === "completed" ? inspection : null;
}

// After "Retour accepté": the client gets the result and, when the hold was released, its confirmation (article 7),
// with the return report. Only for a return inspected in the console. Never throws: written to the journal.
export async function sendReturnResult(reservationId: string, actor: AuditActor, depositReleased: boolean): Promise<void> {
  const inspection = await returnInspectionOf(reservationId);
  if (!inspection) return;
  const reservation = await prisma.reservation.findUnique({ where: { id: reservationId }, include: { client: true } });
  if (!reservation) return;
  try {
    const attachment = await reportAttachment(inspection.id, "return", reservationRef(reservationId));
    const { subject, html } = returnResultEmail({
      firstName: reservation.client.firstName,
      trailerLabel: `${inspection.trailerName} (${inspection.trailerSize})`,
      inspectedOn: fmt(quebecDay(inspection.completedAt ?? new Date())),
      depositReleased,
      hasReport: Boolean(attachment),
    });
    await getMailer().send({ to: reservation.client.email, subject, html, attachments: attachment ? [attachment] : undefined });
    await prisma.inspection.update({ where: { id: inspection.id }, data: { clientNotifiedAt: new Date() } });
    await logAudit({
      action: "inspection_result_emailed",
      reservationId,
      actor,
      details: { kind: "return_result", to: reservation.client.email, attached: Boolean(attachment) },
    });
  } catch (error) {
    console.error("Return result e-mail failed", reservationId, error);
    await logAudit({
      action: "email_failed",
      reservationId,
      actor,
      details: { kind: "inspection_result", message: (error instanceof Error ? error.message : "unknown").slice(0, 300) },
    });
  }
}

export type ClaimResult = { observationsUntil: Date; to: string };

// "Réclamer un montant" (owner): the photos (in the report), the breakdown and the amount go to the client, who has
// 2 working days to answer; the charge itself stays a separate step. Refused when the report is not in SharePoint
// (the photos must go with the claim) or the e-mail cannot leave.
export async function sendDepositClaim(
  inspectionId: string,
  claim: { amountCents: number; details: string },
  admin: InspectionAdmin,
): Promise<ClaimResult> {
  const inspection = await loadInspection(inspectionId);
  if (inspection.kind !== "return" || inspection.status !== "completed") {
    throw new InspectionError("Le décompte suit une inspection de retour terminée", 409);
  }
  const reservation = await prisma.reservation.findUnique({ where: { id: inspection.reservationId }, include: { client: true } });
  if (!reservation) throw new InspectionError("Réservation introuvable", 404);
  if (reservation.depositStatus !== "authorized") throw new InspectionError("Aucune retenue active sur laquelle réclamer un montant", 409);
  if (claim.amountCents > reservation.depositAmount) throw new InspectionError("Le montant dépasse la retenue du dépôt", 400);

  const attachment = await reportAttachment(inspection.id, "return", reservationRef(reservation.id));
  if (!attachment) {
    throw new InspectionError("Le rapport de retour n'est pas dans SharePoint : réessayez le classement avant d'envoyer le décompte", 409, "report_missing");
  }
  const handover = await otherInspection(reservation.id, "handover");
  const damages = newDamages(handover?.status === "completed" ? asChecklist(handover.checklist) : null, asChecklist(inspection.checklist), inspection.trailerSize);
  const observationsUntil = workingDaysDeadline(OBSERVATION_WORKING_DAYS);
  const { subject, html } = depositClaimEmail({
    firstName: reservation.client.firstName,
    trailerLabel: `${inspection.trailerName} (${inspection.trailerSize})`,
    inspectedOn: fmt(quebecDay(inspection.completedAt ?? new Date())),
    damages: damages.map((d) => ({ label: d.point.label, note: d.return?.note ?? "" })),
    amountCents: claim.amountCents,
    details: claim.details,
    observationsUntil: deadlineText(observationsUntil),
    hasReport: true,
  });
  const actor = { type: "admin" as const, id: admin.id };
  try {
    await getMailer().send({ to: reservation.client.email, subject, html, attachments: [attachment] });
  } catch (error) {
    const message = (error instanceof Error ? error.message : "unknown").slice(0, 300);
    await logAudit({ action: "email_failed", reservationId: reservation.id, actor, details: { kind: "deposit_claim", message } });
    throw new InspectionError("Le courriel au client n'est pas parti : le décompte n'est pas envoyé", 502, "email_failed");
  }
  const now = new Date();
  await prisma.inspection.update({
    where: { id: inspection.id },
    data: { claimAmountCents: claim.amountCents, claimDetails: claim.details, claimSentAt: now, observationsUntil, clientNotifiedAt: now },
  });
  await logAudit({
    action: "deposit_claim_sent",
    reservationId: reservation.id,
    actor,
    details: { inspectionId, amountCents: claim.amountCents, observationsUntil: observationsUntil.toISOString(), to: reservation.client.email },
  });
  return { observationsUntil, to: reservation.client.email };
}
