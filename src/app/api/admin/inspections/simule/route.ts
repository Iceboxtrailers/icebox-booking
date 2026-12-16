import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { getLocalFileStore } from "@/lib/providers/sharepoint";

// The simulated SharePoint (SHAREPOINT_PROVIDER=local, never on Vercel). PUT is the pre-authenticated upload address
// the phone sends a photo to, in pieces, with no session of its own (like SharePoint's); GET opens a file for whoever
// tests ("Ouvrir dans SharePoint").
export async function PUT(request: Request) {
  const store = getLocalFileStore();
  if (!store) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  const token = new URL(request.url).searchParams.get("jeton") ?? "";
  const bytes = new Uint8Array(await request.arrayBuffer());
  const { status, body } = await store.receiveChunk(token, request.headers.get("Content-Range"), bytes);
  return NextResponse.json(body, { status });
}

export async function GET(request: Request) {
  const guard = await requireAdmin();
  if (guard.error) return guard.error;
  const store = getLocalFileStore();
  if (!store) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  const file = await store.read(new URL(request.url).searchParams.get("element") ?? "");
  if (!file) return NextResponse.json({ error: "Introuvable" }, { status: 404 });
  return new NextResponse(Buffer.from(file.bytes), {
    headers: { "Content-Type": file.contentType, "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}` },
  });
}
