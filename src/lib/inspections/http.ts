import { NextResponse } from "next/server";
import { FileStoreError } from "@/lib/providers/sharepoint";
import { InspectionError } from "./service";

// The answer of an inspection route that failed: a refusal says why (and what is missing), SharePoint says what it
// answered, anything else stays in the server log.
export function inspectionErrorResponse(error: unknown): NextResponse {
  if (error instanceof InspectionError) {
    return NextResponse.json({ error: error.message, code: error.code, ...(error.details ?? {}) }, { status: error.status });
  }
  if (error instanceof FileStoreError) {
    return NextResponse.json({ error: error.message, code: "sharepoint" }, { status: 502 });
  }
  console.error("Inspection request failed", error);
  return NextResponse.json({ error: "Erreur inattendue : réessayez" }, { status: 500 });
}

export async function readJson(request: Request): Promise<unknown> {
  return request.json().catch(() => null);
}
