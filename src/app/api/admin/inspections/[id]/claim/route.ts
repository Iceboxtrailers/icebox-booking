import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/admin-auth";
import { depositClaimSchema } from "@/lib/inspections/schemas";
import { sendDepositClaim } from "@/lib/inspections/notify";
import { inspectionErrorResponse, readJson } from "@/lib/inspections/http";

export const maxDuration = 30;

// "Réclamer un montant" (owner): the breakdown, the amount and the report go to the client, who has 2 working days to
// answer before the deposit is charged (article 7).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireOwner();
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = depositClaimSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide" }, { status: 400 });
  }
  try {
    const result = await sendDepositClaim(id, parsed.data, guard.admin);
    return NextResponse.json({ observationsUntil: result.observationsUntil.toISOString(), to: result.to });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
