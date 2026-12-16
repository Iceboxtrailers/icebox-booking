// A simulated SharePoint on the disk, for local work and the tests: the same calls as graph.ts, files under
// uploads/sharepoint-simule/<library>/ (or SHAREPOINT_SIMULATION_DIR). Like SharePoint, it gives the phone a
// pre-authenticated upload address (a signed token on our own route, /api/admin/inspections/simule) that takes the
// file in pieces with Content-Range. Never used on Vercel (see index.ts).
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { FileStoreError, type DriveItem, type FileStore, type ThumbnailSize, type UploadSession } from "./types";

export const LOCAL_DRIVE_ID = "local";
export const SIMULATION_ROUTE = "/api/admin/inspections/simule";
const SESSION_MS = 60 * 60 * 1000;

const b64url = (data: Buffer | string) => Buffer.from(data).toString("base64url");

function secret(): string {
  return process.env.AUTH_SECRET || "simulated-sharepoint";
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function itemIdFor(relativePath: string): string {
  return b64url(relativePath);
}

function contentTypeOf(name: string): string {
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "png") return "image/png";
  if (ext === "pdf") return "application/pdf";
  return "application/octet-stream";
}

export class LocalFileStore implements FileStore {
  readonly mode = "local" as const;
  readonly root: string;

  constructor(baseDir: string, library: string) {
    this.root = resolve(baseDir, library);
  }

  // A path inside the library, never outside it.
  private full(relativePath: string): string {
    const target = resolve(this.root, relativePath);
    if (target !== this.root && !target.startsWith(this.root + sep)) throw new FileStoreError("Chemin refusé", 400);
    return target;
  }

  private relativeOf(segments: string[]): string {
    return segments.join("/");
  }

  private async itemAt(relativePath: string): Promise<DriveItem | null> {
    try {
      const info = await stat(this.full(relativePath));
      const name = relativePath.split("/").pop() ?? "";
      return { id: itemIdFor(relativePath), name, size: info.isFile() ? info.size : 0, webUrl: `${SIMULATION_ROUTE}?element=${itemIdFor(relativePath)}` };
    } catch {
      return null;
    }
  }

  private pathOfItem(itemId: string): string {
    const relativePath = Buffer.from(itemId, "base64url").toString("utf8");
    this.full(relativePath);
    return relativePath;
  }

  async libraryDriveId(): Promise<string> {
    await mkdir(this.root, { recursive: true });
    return LOCAL_DRIVE_ID;
  }

  async ensureFolder(_driveId: string, folder: string[]): Promise<DriveItem> {
    const relativePath = this.relativeOf(folder);
    await mkdir(this.full(relativePath), { recursive: true });
    return (await this.itemAt(relativePath))!;
  }

  async getItem(_driveId: string, path: string[]): Promise<DriveItem | null> {
    return this.itemAt(this.relativeOf(path));
  }

  async createUploadSession(_driveId: string, folder: string[], fileName: string): Promise<UploadSession> {
    const expiresAt = Date.now() + SESSION_MS;
    const payload = b64url(JSON.stringify({ p: this.relativeOf([...folder, fileName]), e: expiresAt }));
    return { uploadUrl: `${SIMULATION_ROUTE}?jeton=${payload}.${sign(payload)}`, expiresAt: new Date(expiresAt).toISOString() };
  }

  // One piece of an upload sent to the simulated address. Like Graph: 202 with the next range expected, then the item
  // once the last byte is in.
  async receiveChunk(
    token: string,
    contentRange: string | null,
    bytes: Uint8Array,
  ): Promise<{ status: number; body: Record<string, unknown> }> {
    const [payload, signature] = token.split(".");
    const expected = payload ? sign(payload) : "";
    if (!payload || !signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
      return { status: 401, body: { error: { code: "unauthenticated", message: "Jeton d'envoi invalide" } } };
    }
    let relativePath: string;
    let expiresAt: number;
    try {
      ({ p: relativePath, e: expiresAt } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { p: string; e: number });
    } catch {
      return { status: 401, body: { error: { code: "unauthenticated", message: "Jeton d'envoi invalide" } } };
    }
    if (Date.now() > expiresAt) return { status: 404, body: { error: { code: "itemNotFound", message: "Session d'envoi expirée" } } };

    const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange ?? "");
    if (!range) return { status: 400, body: { error: { code: "invalidRange", message: "Content-Range manquant" } } };
    const [start, end, total] = range.slice(1).map(Number);
    if (end - start + 1 !== bytes.byteLength || end >= total) {
      return { status: 400, body: { error: { code: "invalidRange", message: "Taille du morceau incorrecte" } } };
    }

    const sessions = join(this.root, ".sessions");
    await mkdir(sessions, { recursive: true });
    const part = join(sessions, `${createHash("sha256").update(token).digest("hex")}.part`);
    const already = await stat(part).then((s) => s.size).catch(() => 0);
    if (start !== already) return { status: 416, body: { nextExpectedRanges: [`${already}-`] } };

    const handle = await open(part, already === 0 ? "w" : "r+");
    try {
      await handle.write(bytes, 0, bytes.byteLength, start);
    } finally {
      await handle.close();
    }
    if (end + 1 < total) return { status: 202, body: { nextExpectedRanges: [`${end + 1}-`] } };

    const target = this.full(relativePath);
    await mkdir(dirname(target), { recursive: true });
    await rename(part, target);
    const item = (await this.itemAt(relativePath))!;
    return { status: 201, body: { id: item.id, name: item.name, size: item.size, webUrl: item.webUrl } };
  }

  async uploadFile(_driveId: string, folder: string[], fileName: string, bytes: Uint8Array, _contentType?: string): Promise<DriveItem> {
    void _contentType;
    const relativePath = this.relativeOf([...folder, fileName]);
    const target = this.full(relativePath);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, bytes);
    return (await this.itemAt(relativePath))!;
  }

  async download(_driveId: string, itemId: string): Promise<Uint8Array> {
    try {
      return new Uint8Array(await readFile(this.full(this.pathOfItem(itemId))));
    } catch (error) {
      if (error instanceof FileStoreError) throw error;
      throw new FileStoreError("Introuvable dans SharePoint", 404);
    }
  }

  // No image library here: the "smaller copy" is the file itself.
  async thumbnail(_driveId: string, itemId: string, _size: ThumbnailSize) {
    void _size;
    try {
      const relativePath = this.pathOfItem(itemId);
      return { bytes: new Uint8Array(await readFile(this.full(relativePath))), contentType: contentTypeOf(relativePath) };
    } catch {
      return null;
    }
  }

  async deleteItem(_driveId: string, itemId: string): Promise<void> {
    await rm(this.full(this.pathOfItem(itemId)), { force: true });
  }

  // The simulated "Ouvrir dans SharePoint": the file itself, for the person testing.
  async read(itemId: string): Promise<{ bytes: Uint8Array; contentType: string; name: string } | null> {
    try {
      const relativePath = this.pathOfItem(itemId);
      return { bytes: new Uint8Array(await readFile(this.full(relativePath))), contentType: contentTypeOf(relativePath), name: relativePath.split("/").pop() ?? "" };
    } catch {
      return null;
    }
  }

  // For the tests: every file of the library, as paths.
  async listFiles(): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string) => {
      for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.name === ".sessions") continue;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else out.push(relative(this.root, full).split(sep).join("/"));
      }
    };
    await walk(this.root);
    return out.sort();
  }
}
