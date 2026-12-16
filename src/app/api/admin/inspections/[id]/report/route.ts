import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { loadInspection, reportBytes } from "@/lib/inspections/service";
import { reportFileName } from "@/lib/inspections/naming";
import { inspectionErrorResponse } from "@/lib/inspections/http";
import type { InspectionKind } from "@/lib/inspections/checklist";

// The report as filed in SharePoint, opened in the phone's PDF viewer (staff need no Microsoft account).
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  try {
    const inspection = await loadInspection(id);
    const bytes = await reportBytes(id);
    if (!bytes) return NextResponse.json({ error: "Rapport pas encore classé dans SharePoint" }, { status: 404 });
    const name = reportFileName(inspection.kind as InspectionKind);
    return new NextResponse(Buffer.from(bytes), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
