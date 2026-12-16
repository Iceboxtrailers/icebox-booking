// No trailer leaves without an active deposit hold. One rule for both ways a rental starts: the end of the handover
// inspection ("Terminer la remise") and the owner's handover without inspection on the booking sheet.
import type { AdminRole } from "@/lib/constants";

export type HandoverDepositInput = {
  depositStatus: string;
  depositExpiresAt: Date | null;
  returnDate: Date | null;
};

export type HandoverDepositDecision =
  | { ok: true; waived: boolean }
  | { ok: false; status: 403 | 409; error: string; code: "owner_only" | "deposit_required" | "deposit_expires_before_return" };

export function checkHandoverDeposit(
  reservation: HandoverDepositInput,
  options: { role: AdminRole; waiveDeposit?: boolean; acknowledgeDepositExpiry?: boolean; now?: Date },
): HandoverDepositDecision {
  const now = options.now ?? new Date();
  // The owner may let the trailer go when the deposit was taken another way (transfer, cash).
  if (options.waiveDeposit) {
    if (options.role !== "owner") {
      return { ok: false, status: 403, error: "Seul le propriétaire peut dispenser le dépôt", code: "owner_only" };
    }
    return { ok: true, waived: true };
  }
  if (reservation.depositStatus !== "authorized") {
    return {
      ok: false,
      status: 409,
      error: "Aucun dépôt retenu : placez la retenue avant la remise de la remorque",
      code: "deposit_required",
    };
  }
  if (reservation.depositExpiresAt && reservation.depositExpiresAt < now) {
    return { ok: false, status: 409, error: "La retenue a expiré : renouvelez-la avant la remise", code: "deposit_required" };
  }
  if (
    reservation.depositExpiresAt &&
    reservation.returnDate &&
    reservation.depositExpiresAt < reservation.returnDate &&
    !options.acknowledgeDepositExpiry
  ) {
    return {
      ok: false,
      status: 409,
      error: "La retenue expire avant la date de retour : un renouvellement sera nécessaire pendant la location",
      code: "deposit_expires_before_return",
    };
  }
  return { ok: true, waived: false };
}
