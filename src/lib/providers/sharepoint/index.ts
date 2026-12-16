// Which SharePoint the inspections use. Set in Vercel (Production):
//   SHAREPOINT_TENANT_ID, SHAREPOINT_CLIENT_ID  the app registration "ICEBOX Réservations – SharePoint"
//   SHAREPOINT_LIBRARY        the library: "TEST_Remorques" for the trial, then "Remorques"
//   SHAREPOINT_SITE_ID        optional: the IceBox site (default below)
// No secret: ERACO's directory forbids client secrets, so on Vercel the site shows Entra its own OIDC token (Vercel ›
// Settings › Security › OIDC Federation, trusted by the federated credential "vercel-icebox-booking-master-production").
// Where secrets are allowed, SHAREPOINT_CLIENT_SECRET (and SHAREPOINT_SECRET_EXPIRES, "YYYY-MM-DD", for the owner's
// reminder a month before) still work, and win over the OIDC token.
// Locally and in the tests, SHAREPOINT_PROVIDER=local uses a simulated SharePoint on the disk instead. Without either,
// the inspections stay off and the console works as before (handover button, return photos).
import path from "node:path";
import { getVercelOidcToken } from "@vercel/oidc";
import { GraphFileStore, type GraphConfig, type GraphCredential } from "./graph";
import { LocalFileStore } from "./local";
import type { FileStore } from "./types";

export type { DriveItem, FileStore, ThumbnailSize } from "./types";
export { FileStoreError } from "./types";

// The IceBox site of ERACO's tenant (eracoconstructioninc.sharepoint.com/sites/IceBox).
export const ICEBOX_SITE_ID =
  "eracoconstructioninc.sharepoint.com,176d2a71-caed-440c-b050-b87222461549,ba934d86-ba24-496e-8ab0-8341b16294ac";

export function graphConfig(): GraphConfig | null {
  const tenantId = process.env.SHAREPOINT_TENANT_ID?.trim();
  const clientId = process.env.SHAREPOINT_CLIENT_ID?.trim();
  const library = process.env.SHAREPOINT_LIBRARY?.trim();
  const credential = graphCredential();
  if (!tenantId || !clientId || !library || !credential) return null;
  return { tenantId, clientId, credential, library, siteId: process.env.SHAREPOINT_SITE_ID?.trim() || ICEBOX_SITE_ID };
}

// How the site proves who it is to Entra: the secret if there is one, otherwise on Vercel the deployment's OIDC token
// (read from the request being served, so only ever asked for while answering one). Elsewhere, nothing.
function graphCredential(): GraphCredential | null {
  const secret = process.env.SHAREPOINT_CLIENT_SECRET?.trim();
  if (secret) return { kind: "secret", secret };
  if (process.env.VERCEL) return { kind: "assertion", assertion: () => getVercelOidcToken() };
  return null;
}

export function fileStoreMode(): "graph" | "local" | null {
  // The simulation writes to the disk: never on Vercel, where the disk is read-only and the data would be lost.
  if (process.env.SHAREPOINT_PROVIDER === "local" && !process.env.VERCEL) return "local";
  return graphConfig() ? "graph" : null;
}

export function inspectionsEnabled(): boolean {
  return fileStoreMode() !== null;
}

export function libraryName(): string {
  return process.env.SHAREPOINT_LIBRARY?.trim() || "TEST_Remorques";
}

let instance: { key: string; store: FileStore } | null = null;

export function getFileStore(): FileStore | null {
  const mode = fileStoreMode();
  if (!mode) return null;
  const key = `${mode}:${libraryName()}:${process.env.SHAREPOINT_SIMULATION_DIR ?? ""}`;
  if (instance?.key === key) return instance.store;
  const store =
    mode === "local"
      ? new LocalFileStore(process.env.SHAREPOINT_SIMULATION_DIR || path.join(process.cwd(), "uploads", "sharepoint-simule"), libraryName())
      : new GraphFileStore(graphConfig()!);
  instance = { key, store };
  return store;
}

export function getLocalFileStore(): LocalFileStore | null {
  const store = getFileStore();
  return store instanceof LocalFileStore ? store : null;
}

// A month before the secret of the app registration expires, the console says so (it is made for 24 months). With
// Vercel's OIDC token there is no secret, and nothing expires.
export function sharePointSecretReminder(now: Date = new Date()): { expiresOn: string; daysLeft: number } | null {
  const expires = process.env.SHAREPOINT_SECRET_EXPIRES?.trim();
  if (!expires || !/^\d{4}-\d{2}-\d{2}$/.test(expires) || fileStoreMode() !== "graph") return null;
  if (graphConfig()?.credential.kind !== "secret") return null;
  const daysLeft = Math.ceil((new Date(`${expires}T00:00:00Z`).getTime() - now.getTime()) / 86_400_000);
  return daysLeft <= 31 ? { expiresOn: expires, daysLeft } : null;
}
