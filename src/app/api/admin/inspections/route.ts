import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { inspectionStartSchema } from "@/lib/inspections/schemas";
import { startInspection } from "@/lib/inspections/service";
import { inspectionErrorResponse, readJson } from "@/lib/inspections/http";

// Starts the handover or the return inspection of a rental, or gives back the one already started.
export async function POST(request: Request) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const parsed = inspectionStartSchema.safeParse(await readJson(request));
  if (!parsed.success) return NextResponse.json({ error: "Requête invalide" }, { status: 400 });
  try {
    const inspection = await startInspection(parsed.data.reservationId, parsed.data.kind, guard.admin);
    return NextResponse.json({ id: inspection.id, status: inspection.status });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
