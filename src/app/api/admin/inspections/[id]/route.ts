import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { inspectionDraftSchema } from "@/lib/inspections/schemas";
import { saveDraft } from "@/lib/inspections/service";
import { flowView, inspectionView } from "@/lib/inspections/view";
import { inspectionErrorResponse, readJson } from "@/lib/inspections/http";

// The inspection as the phone shows it (read again after a reconnection, or to see another phone's work).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  try {
    return NextResponse.json(await flowView(id));
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}

// The checklist, the readings and the notes, saved as they are filled in.
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = inspectionDraftSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide" }, { status: 400 });
  }
  try {
    const inspection = await saveDraft(id, parsed.data);
    return NextResponse.json({ inspection: inspectionView(inspection, new Map()) });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
