import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { removePhoto } from "@/lib/inspections/service";
import { inspectionErrorResponse } from "@/lib/inspections/http";

// A close-up or a free photo taken by mistake, removed (from SharePoint too) while the inspection is open.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string; photoId: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id, photoId } = await params;
  try {
    await removePhoto(id, photoId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
