import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { photoUploadSchema } from "@/lib/inspections/schemas";
import { requestPhotoUpload } from "@/lib/inspections/service";
import { photoView } from "@/lib/inspections/view";
import { inspectionErrorResponse, readJson } from "@/lib/inspections/http";

// Before the phone sends a photo: its name in SharePoint and the pre-authenticated address the bytes go to. The photo
// itself never passes through this site (Vercel limits a request to 4.5 MB; a full-resolution photo is more).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { id } = await params;
  const parsed = photoUploadSchema.safeParse(await readJson(request));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Requête invalide" }, { status: 400 });
  }
  try {
    const { photo, uploadUrl } = await requestPhotoUpload(id, parsed.data);
    return NextResponse.json({ photo: photoView(photo), uploadUrl });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
