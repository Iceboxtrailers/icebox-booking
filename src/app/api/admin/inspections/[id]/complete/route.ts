import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { inspectionCompleteSchema } from "@/lib/inspections/schemas";
import { completeInspection } from "@/lib/inspections/service";
import { inspectionErrorResponse, readJson } from "@/lib/inspections/http";

// The report is drawn from the photos in SharePoint: allow the time it takes.
export const maxDuration = 60;

// "Terminer la remise" / "Terminer le retour".
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = inspectionCompleteSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide" }, { status: 400 });
  }
  try {
    const result = await completeInspection(id, parsed.data, guard.admin);
    return NextResponse.json({ filed: result.filed, filingError: result.filingError, newDamages: result.newDamages });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
