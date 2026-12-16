// SharePoint through Microsoft Graph, with the site's own app registration ("ICEBOX Réservations – SharePoint"):
// client credentials (an app-only token), permission Sites.Selected with the "write" role on the IceBox site only.
// ERACO's directory forbids client secrets, so on Vercel the site proves who it is with the deployment's own OIDC token
// (Vercel's federation, trusted by a federated credential of the app registration). A client secret still works where
// secrets are allowed. This code never writes either down.
import { FileStoreError, type DriveItem, type FileStore, type ThumbnailSize, type UploadSession } from "./types";

export type GraphCredential =
  | { kind: "secret"; secret: string }
  // Asked for each new app token, never kept: Vercel's token lives only as long as the request that carries it.
  | { kind: "assertion"; assertion: () => Promise<string> };

export type GraphConfig = {
  tenantId: string;
  clientId: string;
  credential: GraphCredential;
  siteId: string;
  // The display name of the document library, e.g. "TEST_Remorques" or "Remorques".
  library: string;
};

const GRAPH = "https://graph.microsoft.com/v1.0";
// Graph wants the pieces of an upload in multiples of 320 KiB; under 4 MiB a file goes in one request.
const CHUNK = 320 * 1024 * 12;
const SIMPLE_UPLOAD_MAX = 4 * 1024 * 1024;

const THUMBNAIL: Record<ThumbnailSize, string> = { small: "c480x480", medium: "c1024x1024", large: "c2048x2048" };

// A path segment in a Graph address. encodeURIComponent leaves ' ( ) * ! as they are: encoded too.
function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/['()*!]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}
export function graphPath(segments: string[]): string {
  return segments.map(encodeSegment).join("/");
}

type Json = Record<string, unknown>;

function toItem(data: Json): DriveItem {
  return {
    id: String(data.id),
    name: String(data.name ?? ""),
    size: typeof data.size === "number" ? data.size : 0,
    webUrl: typeof data.webUrl === "string" ? data.webUrl : null,
  };
}

// The owner reads these in the console and the journal: what went wrong, in words.
function describe(status: number, code: string | undefined, message: string, credential?: GraphCredential["kind"]): string {
  // AADSTS7002xx: no federated credential matches the token's issuer, subject or audience, or the token is too old.
  if (credential === "assertion" && (code === "invalid_client" || /AADSTS7002/.test(message))) {
    return "Entra refuse le jeton de ce site Vercel : vérifiez l'identifiant fédéré de l'application SharePoint (émetteur, sujet, audience)";
  }
  if (code === "invalid_client" || /AADSTS7000222/.test(message)) {
    return "Le secret de l'application SharePoint a expiré ou est invalide : créez-en un nouveau et collez-le dans Vercel";
  }
  if (/AADSTS700016|AADSTS90002/.test(message)) return "L'application SharePoint ou le locataire est introuvable : vérifiez les identifiants dans Vercel";
  if (status === 401 || status === 403) return "SharePoint refuse l'accès au site IceBox : l'autorisation de l'application est à vérifier";
  if (status === 404) return "Introuvable dans SharePoint";
  if (status === 423) return "Fichier verrouillé dans SharePoint (ouvert ailleurs ?)";
  if (status === 507) return "L'espace de stockage SharePoint est plein";
  if (status === 0) return "SharePoint injoignable (réseau)";
  return `SharePoint a répondu ${status}${message ? ` : ${message}` : ""}`;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export class GraphFileStore implements FileStore {
  readonly mode = "graph" as const;
  private token: { value: string; expiresAt: number } | null = null;
  private drive: string | null = null;

  constructor(
    private readonly config: GraphConfig,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
    private readonly sleep: (ms: number) => Promise<void> = wait,
  ) {}

  // ---- authentication ------------------------------------------------------------------------------------------

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const body = new URLSearchParams({
      client_id: this.config.clientId,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default",
    });
    const credential = this.config.credential;
    if (credential.kind === "secret") body.set("client_secret", credential.secret);
    else {
      let assertion: string;
      try {
        assertion = await credential.assertion();
      } catch {
        throw new FileStoreError(
          "Le site n'a pas obtenu son jeton Vercel pour se présenter à SharePoint : vérifiez dans Vercel › Settings › Security que « Secure Backend Access with OIDC Federation » est actif",
          0,
          "oidc_token_missing",
        );
      }
      body.set("client_assertion_type", "urn:ietf:params:oauth:client-assertion-type:jwt-bearer");
      body.set("client_assertion", assertion);
    }
    let res: Response;
    try {
      res = await this.fetchImpl(`https://login.microsoftonline.com/${encodeURIComponent(this.config.tenantId)}/oauth2/v2.0/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });
    } catch {
      throw new FileStoreError(describe(0, undefined, ""), 0);
    }
    const data = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok || typeof data.access_token !== "string") {
      const code = typeof data.error === "string" ? data.error : undefined;
      const message = typeof data.error_description === "string" ? data.error_description.split("\n")[0] : "";
      throw new FileStoreError(describe(res.status, code, message, credential.kind), res.status, code);
    }
    const lifetime = typeof data.expires_in === "number" ? data.expires_in : Number(data.expires_in) || 3600;
    this.token = { value: data.access_token, expiresAt: Date.now() + lifetime * 1000 };
    return this.token.value;
  }

  // ---- requests ------------------------------------------------------------------------------------------------

  // A Graph call with the app's token. Throttling (429) and short outages (503, 504) are retried twice, waiting what
  // SharePoint asks (at most 10 s). `accept` lists statuses the caller handles itself (404 for "not there").
  private async call(
    method: string,
    path: string,
    init: { json?: unknown; body?: BodyInit; contentType?: string; accept?: number[]; redirect?: RequestRedirect } = {},
  ): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const headers: Record<string, string> = { Authorization: `Bearer ${await this.accessToken()}` };
      let body = init.body;
      if (init.json !== undefined) {
        headers["Content-Type"] = "application/json";
        body = JSON.stringify(init.json);
      } else if (init.contentType) headers["Content-Type"] = init.contentType;

      let res: Response;
      try {
        res = await this.fetchImpl(path.startsWith("https://") ? path : `${GRAPH}${path}`, {
          method,
          headers,
          body,
          redirect: init.redirect ?? "follow",
        });
      } catch {
        if (attempt < 2) {
          await this.sleep(1000 * (attempt + 1));
          continue;
        }
        throw new FileStoreError(describe(0, undefined, ""), 0);
      }
      if ((res.status === 429 || res.status === 503 || res.status === 504) && attempt < 2) {
        const retryAfter = Number(res.headers.get("Retry-After"));
        await this.sleep(Math.min(10_000, Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * (attempt + 1)));
        continue;
      }
      if (res.ok || (res.status >= 300 && res.status < 400) || init.accept?.includes(res.status)) return res;
      throw await this.failure(res);
    }
  }

  private async failure(res: Response): Promise<FileStoreError> {
    const data = (await res.json().catch(() => ({}))) as Json;
    const error = (data.error ?? {}) as Json;
    const code = typeof error.code === "string" ? error.code : undefined;
    const message = typeof error.message === "string" ? error.message : "";
    return new FileStoreError(describe(res.status, code, message), res.status, code);
  }

  // Downloads that Graph answers with a redirect to a pre-authenticated address: that address is fetched without the
  // token (some SharePoint servers refuse a request that carries one).
  private async fetchContent(path: string, accept: number[] = []): Promise<Response | null> {
    const res = await this.call("GET", path, { redirect: "manual", accept: [404, ...accept] });
    if (res.status === 404 || accept.includes(res.status)) return null;
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("Location");
      if (!location) throw new FileStoreError(describe(res.status, undefined, "redirection sans adresse"), res.status);
      let file: Response;
      try {
        file = await this.fetchImpl(location);
      } catch {
        throw new FileStoreError(describe(0, undefined, ""), 0);
      }
      if (file.status === 404) return null;
      if (!file.ok) throw await this.failure(file);
      return file;
    }
    return res;
  }

  // ---- library and folders ---------------------------------------------------------------------------------------

  async libraryDriveId(): Promise<string> {
    if (this.drive) return this.drive;
    const res = await this.call("GET", `/sites/${this.config.siteId}/drives?$select=id,name,webUrl`);
    const data = (await res.json()) as { value?: { id: string; name: string }[] };
    const wanted = this.config.library.trim().toLowerCase();
    const drive = data.value?.find((d) => d.name.trim().toLowerCase() === wanted);
    if (!drive) {
      throw new FileStoreError(`La bibliothèque « ${this.config.library} » est introuvable dans le site IceBox : créez-la ou corrigez son nom dans Vercel`, 404, "library_not_found");
    }
    this.drive = drive.id;
    return drive.id;
  }

  async getItem(driveId: string, path: string[]): Promise<DriveItem | null> {
    const res = await this.call("GET", `/drives/${driveId}/root:/${graphPath(path)}?$select=id,name,size,webUrl`, { accept: [404] });
    if (res.status === 404) return null;
    return toItem((await res.json()) as Json);
  }

  async ensureFolder(driveId: string, folder: string[]): Promise<DriveItem> {
    const existing = await this.getItem(driveId, folder);
    if (existing) return existing;
    let parent: DriveItem | null = null;
    for (let depth = 1; depth <= folder.length; depth++) {
      const here = folder.slice(0, depth);
      const found = depth < folder.length ? await this.getItem(driveId, here) : null;
      if (found) {
        parent = found;
        continue;
      }
      const children: string = parent ? `/drives/${driveId}/items/${parent.id}/children` : `/drives/${driveId}/root/children`;
      const res = await this.call("POST", children, {
        json: { name: here[here.length - 1], folder: {}, "@microsoft.graph.conflictBehavior": "fail" },
        accept: [409],
      });
      // 409: someone made it in the meantime.
      parent = res.status === 409 ? await this.getItem(driveId, here) : toItem((await res.json()) as Json);
      if (!parent) throw new FileStoreError(describe(404, undefined, ""), 404);
    }
    return parent!;
  }

  // ---- files -----------------------------------------------------------------------------------------------------

  async createUploadSession(driveId: string, folder: string[], fileName: string): Promise<UploadSession> {
    const res = await this.call("POST", `/drives/${driveId}/root:/${graphPath([...folder, fileName])}:/createUploadSession`, {
      json: { item: { "@microsoft.graph.conflictBehavior": "replace" } },
    });
    const data = (await res.json()) as Json;
    if (typeof data.uploadUrl !== "string") throw new FileStoreError(describe(res.status, undefined, "pas d'adresse d'envoi"), res.status);
    return { uploadUrl: data.uploadUrl, expiresAt: typeof data.expirationDateTime === "string" ? data.expirationDateTime : null };
  }

  async uploadFile(driveId: string, folder: string[], fileName: string, bytes: Uint8Array, contentType: string): Promise<DriveItem> {
    if (bytes.byteLength <= SIMPLE_UPLOAD_MAX) {
      const res = await this.call(
        "PUT",
        `/drives/${driveId}/root:/${graphPath([...folder, fileName])}:/content?@microsoft.graph.conflictBehavior=replace`,
        { body: Buffer.from(bytes), contentType },
      );
      return toItem((await res.json()) as Json);
    }
    // A larger file (a report full of photos) goes in pieces to an upload session, as the phone does.
    const { uploadUrl } = await this.createUploadSession(driveId, folder, fileName);
    const total = bytes.byteLength;
    for (let start = 0; start < total; start += CHUNK) {
      const end = Math.min(start + CHUNK, total) - 1;
      let res: Response;
      try {
        res = await this.fetchImpl(uploadUrl, {
          method: "PUT",
          headers: { "Content-Length": String(end - start + 1), "Content-Range": `bytes ${start}-${end}/${total}` },
          body: Buffer.from(bytes.subarray(start, end + 1)),
        });
      } catch {
        throw new FileStoreError(describe(0, undefined, ""), 0);
      }
      if (!res.ok) throw await this.failure(res);
      if (end === total - 1) return toItem((await res.json()) as Json);
    }
    throw new FileStoreError(describe(0, undefined, "envoi incomplet"), 0);
  }

  async download(driveId: string, itemId: string): Promise<Uint8Array> {
    const res = await this.fetchContent(`/drives/${driveId}/items/${itemId}/content`);
    if (!res) throw new FileStoreError(describe(404, undefined, ""), 404);
    return new Uint8Array(await res.arrayBuffer());
  }

  async thumbnail(driveId: string, itemId: string, size: ThumbnailSize) {
    const res = await this.fetchContent(`/drives/${driveId}/items/${itemId}/thumbnails/0/${THUMBNAIL[size]}/content`, [400]);
    if (!res) return null;
    return { bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("Content-Type") ?? "image/jpeg" };
  }

  async deleteItem(driveId: string, itemId: string): Promise<void> {
    await this.call("DELETE", `/drives/${driveId}/items/${itemId}`, { accept: [404] });
  }
}
