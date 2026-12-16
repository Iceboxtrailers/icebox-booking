import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/admin-auth";
import { getFileStore } from "@/lib/providers/sharepoint";
import { inspectionErrorResponse } from "@/lib/inspections/http";

// A photo of an inspection, in a smaller copy made by SharePoint: "petite" for the lists, "grande" to look closely.
// The address carries the photo's version, so the browser may keep it (a photo taken again gets a new address).
export async function GET(request: Request, { params }: { params: Promise<{ photoId: string }> }) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const { photoId } = await params;
  const size = new URL(request.url).searchParams.get("taille") === "grande" ? "large" : "small";
  try {
    const photo = await prisma.inspectionPhoto.findUnique({ where: { id: photoId }, include: { inspection: { select: { driveId: true } } } });
    const files = getFileStore();
    if (!photo?.driveItemId || !photo.inspection.driveId || !files) return NextResponse.json({ error: "Photo introuvable" }, { status: 404 });
    let copy = await files.thumbnail(photo.inspection.driveId, photo.driveItemId, size);
    // SharePoint has not made its copy yet (a few seconds after the upload): the photo itself.
    if (!copy) copy = { bytes: await files.download(photo.inspection.driveId, photo.driveItemId), contentType: "image/jpeg" };
    return new NextResponse(Buffer.from(copy.bytes), {
      headers: { "Content-Type": copy.contentType, "Cache-Control": "private, max-age=86400" },
    });
  } catch (error) {
    return inspectionErrorResponse(error);
  }
}
