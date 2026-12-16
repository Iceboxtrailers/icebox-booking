import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import { logAudit } from "@/lib/audit";
import { hasConflict, withTrailerLock } from "@/lib/availability";
import { holdsSlot } from "@/lib/constants";
import { syncReservationToQuickBooks } from "@/lib/accounting/sync";
import { getClientDocuments } from "@/lib/admin/documents";
import { getConfirmationEmailProblem } from "@/lib/reservations/confirmation-email";
import { adminReservationUpdateSchema } from "@/lib/validation";
import { refreshContractAfterTermsChange } from "@/lib/reservations/contract-refresh";
import { resolveDeliveryTerms } from "@/lib/reservations/delivery-terms";
import { checkHandoverDeposit } from "@/lib/reservations/handover";
import { inspectionsEnabled } from "@/lib/providers/sharepoint";
import type { DeliveryTerms } from "@/lib/reservations/delivery-terms";
import type { DeliveryOption } from "@/lib/constants";

const RESERVATION_CLIENT_SELECT = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
} as const;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;

  const { id } = await params;
  const reservation = await prisma.reservation.findUnique({
    where: { id },
    include: {
      client: { select: RESERVATION_CLIENT_SELECT },
      trailer: true,
      contract: { select: { pdfUrl: true, signatureStatus: true } },
      returnInspection: true,
      inspections: { select: { id: true, kind: true, status: true, filingStatus: true, claimSentAt: true } },
    },
  });
  if (!reservation) return NextResponse.json({ error: "Introuvable" }, { status: 404 });

  return NextResponse.json({
    ...reservation,
    // The handover and return are inspected on the phone once SharePoint is connected.
    inspectionsEnabled: inspectionsEnabled(),
    documents: await getClientDocuments(reservation.clientId),
    // Why the client's confirmation e-mail did not go out the last time, if it did not.
    confirmationEmailProblem: await getConfirmationEmailProblem(reservation.id),
  });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { admin } = guard;

  const { id } = await params;
  const existing = await prisma.reservation.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Introuvable" }, { status: 404 });

  const body = await request.json().catch(() => null);
  const parsed = adminReservationUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide" }, { status: 400 });
  }

  const {
    pickupDate,
    returnDate,
    trailerId,
    note,
    pickupTime,
    returnTime,
    acknowledgeDepositExpiry,
    waiveDeposit,
    handoverReason,
    deliveryOption,
    usageLocation,
    deliveryFeeCents,
    ...rest
  } = parsed.data;

  // Staff accounts can mark a trailer as departed and edit notes/times; prices,
  // dates, trailer, cancellations and flags stay with the owner.
  if (admin.role === "employee") {
    const forbidden =
      pickupDate !== undefined ||
      returnDate !== undefined ||
      trailerId !== undefined ||
      deliveryOption !== undefined ||
      usageLocation !== undefined ||
      deliveryFeeCents !== undefined ||
      rest.totalAmount !== undefined ||
      rest.isTest !== undefined ||
      (rest.status !== undefined && rest.status !== "in_progress" && rest.status !== existing.status);
    if (forbidden) {
      return NextResponse.json({ error: "Modification réservée au propriétaire" }, { status: 403 });
    }
  }

  // No trailer leaves without an active deposit hold. Once the inspections are on (SharePoint connected), a rental
  // starts with the handover inspection ("Terminer la remise"); only the owner may start one without it, with a reason.
  const startsRental = rest.status === "in_progress" && existing.status !== "in_progress";
  const withoutInspection = startsRental && inspectionsEnabled();
  if (startsRental) {
    if (withoutInspection) {
      if (admin.role !== "owner") {
        return NextResponse.json(
          { error: "La remise se fait par l'inspection de remise (menu Inspections)", code: "handover_inspection_required" },
          { status: 403 },
        );
      }
      if (!handoverReason || handoverReason.trim().length < 3) {
        return NextResponse.json(
          { error: "Indiquez pourquoi la remorque part sans inspection de remise", code: "handover_reason_required" },
          { status: 400 },
        );
      }
    }
    const decision = checkHandoverDeposit(existing, { role: admin.role, waiveDeposit, acknowledgeDepositExpiry });
    if (!decision.ok) return NextResponse.json({ error: decision.error, code: decision.code }, { status: decision.status });
    if (decision.waived) {
      await logAudit({
        action: "departure_deposit_waived",
        reservationId: id,
        actor: { type: "admin", id: admin.id },
        details: { depositStatus: existing.depositStatus },
      });
    }
  }

  // Transport. A fee that no longer fits in the total (or an address missing for a delivery) is refused here. An
  // edit that touches neither the transport nor the price (cancelling, say) is not held up by it.
  const touchesDelivery = deliveryOption !== undefined || usageLocation !== undefined || deliveryFeeCents !== undefined;
  let deliveryTerms: DeliveryTerms | null = null;
  let deliveryChanged = false;
  if (touchesDelivery || rest.totalAmount !== undefined) {
    const resolved = resolveDeliveryTerms(
      { ...existing, deliveryOption: existing.deliveryOption as DeliveryOption },
      { deliveryOption, usageLocation, deliveryFeeCents, totalAmount: rest.totalAmount },
    );
    if (!resolved.ok) return NextResponse.json({ error: resolved.error }, { status: 400 });
    if (touchesDelivery) {
      deliveryTerms = resolved.terms;
      deliveryChanged = resolved.changed;
    }
  }

  const nextTrailerId = trailerId ?? existing.trailerId;
  const nextPickup = pickupDate ? new Date(`${pickupDate}T00:00:00Z`) : existing.pickupDate;
  const nextReturn = returnDate ? new Date(`${returnDate}T00:00:00Z`) : existing.returnDate;

  // Only a booking that holds its trailer can clash with another one: unfinished (pending) and cancelled
  // bookings block nobody. So the check runs when the result holds the trailer and either it starts holding
  // it now (confirming a pending booking, reopening a cancelled one) or its trailer or dates change.
  const nextStatus = rest.status ?? existing.status;
  const startsHolding = holdsSlot(nextStatus) && !holdsSlot(existing.status);
  const mustCheck = Boolean(
    nextTrailerId && nextPickup && nextReturn && holdsSlot(nextStatus) && (startsHolding || trailerId || pickupDate || returnDate),
  );

  const applyUpdate = (db: Pick<typeof prisma, "reservation">) =>
    db.reservation.update({
      where: { id },
      data: {
        ...rest,
        ...(deliveryTerms ?? {}),
        ...(trailerId ? { trailerId } : {}),
        ...(pickupDate ? { pickupDate: nextPickup } : {}),
        ...(returnDate ? { returnDate: nextReturn } : {}),
        ...(note !== undefined ? { note: note || null } : {}),
        ...(pickupTime !== undefined ? { pickupTime: pickupTime || null } : {}),
        ...(returnTime !== undefined ? { returnTime: returnTime || null } : {}),
      },
      include: {
        client: { select: RESERVATION_CLIENT_SELECT },
        trailer: true,
        contract: { select: { pdfUrl: true, signatureStatus: true } },
      },
    });

  let updated;
  if (mustCheck) {
    // Checked and written with the trailer locked, so a client finishing a booking at the same moment
    // cannot take the same dates.
    const start = nextPickup!.toISOString().slice(0, 10);
    const end = nextReturn!.toISOString().slice(0, 10);
    updated = await withTrailerLock(nextTrailerId!, async (tx) => {
      if (await hasConflict(nextTrailerId!, start, end, id, tx)) return null;
      return applyUpdate(tx);
    });
    if (!updated) {
      return NextResponse.json({ error: "Cette remorque est déjà réservée pour ces dates" }, { status: 409 });
    }
  } else {
    updated = await applyUpdate(prisma);
  }

  if (withoutInspection) {
    await logAudit({
      action: "handover_without_inspection",
      reservationId: id,
      actor: { type: "admin", id: admin.id },
      details: { reason: handoverReason!.trim().slice(0, 500) },
    });
  }

  if (rest.status === "confirmed" && existing.status !== "confirmed") {
    await syncReservationToQuickBooks(id, { actorAdminId: admin.id });
  }

  // The contract follows the terms: made again when they changed and it is not signed yet.
  const sameDay = (a: Date | null, b: Date | null) => a?.getTime() === b?.getTime();
  const termsChanged =
    (trailerId !== undefined && trailerId !== existing.trailerId) ||
    !sameDay(nextPickup, existing.pickupDate) ||
    !sameDay(nextReturn, existing.returnDate) ||
    (rest.totalAmount !== undefined && rest.totalAmount !== existing.totalAmount) ||
    deliveryChanged;
  const contractRefresh = termsChanged ? await refreshContractAfterTermsChange(id) : "none";

  return NextResponse.json({ ...updated, contractRefresh });
}
