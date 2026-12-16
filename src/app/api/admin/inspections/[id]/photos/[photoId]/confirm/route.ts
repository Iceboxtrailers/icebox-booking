import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { confirmPhotoUpload } from "@/lib/inspections/service";
import { photoView } from "@/lib/inspections/view";
import { inspectionErrorResponse } from "@/lib/inspections/http";

// The phone sent the last piece: the site checks with SharePoint that the whole photo is there.
export async function POST(_request: Request, { params }: { params: Promise<{ id: string; photoId: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id, photoId } = await params;
  try {
    return NextResponse.json({ photo: photoView(await confirmPhotoUpload(id, photoId)) });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
