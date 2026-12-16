import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { fileInspection } from "@/lib/inspections/service";
import { inspectionErrorResponse } from "@/lib/inspections/http";

export const maxDuration = 60;

// "Réessayer le classement": the report, the signature and the contract filed again in SharePoint.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  try {
    const result = await fileInspection(id);
    return NextResponse.json(result.ok ? { filed: true } : { filed: false, filingError: result.error }, { status: result.ok ? 200 : 502 });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
