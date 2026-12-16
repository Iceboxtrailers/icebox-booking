// The photos waiting to reach SharePoint, kept in the phone's browser (IndexedDB) until SharePoint has them: a photo
// taken where the network is weak, or just before the phone goes to sleep, leaves when the connection comes back, even
// after the page was closed and opened again. Browser only.
import type { PhotoKind } from "../checklist";
import type { PhotoView } from "../view-types";

export type QueuedPhoto = {
  key: string; // `${inspectionId}:${slot}`
  inspectionId: string;
  kind: PhotoKind;
  slot: string;
  pointId: string | null;
  takenAt: string;
  blob: Blob;
};

const DB_NAME = "icebox-inspections";
const STORE = "photos";

// Without IndexedDB (a private window of an old browser), the queue lives as long as the page.
const memory = new Map<string, QueuedPhoto>();
let database: Promise<IDBDatabase | null> | null = null;

function db(): Promise<IDBDatabase | null> {
  database ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: "key" });
        store.createIndex("inspectionId", "inspectionId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return database;
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  return db().then(
    (handle) =>
      new Promise<T | null>((resolve) => {
        if (!handle) return resolve(null);
        try {
          const request = work(handle.transaction(STORE, mode).objectStore(STORE));
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      }),
  );
}

export async function saveQueued(photo: QueuedPhoto): Promise<void> {
  memory.set(photo.key, photo);
  await run("readwrite", (store) => store.put(photo));
}

export async function forgetQueued(key: string): Promise<void> {
  memory.delete(key);
  await run("readwrite", (store) => store.delete(key));
}

export async function queuedFor(inspectionId: string): Promise<QueuedPhoto[]> {
  const stored = await run<QueuedPhoto[]>("readonly", (store) => store.index("inspectionId").getAll(inspectionId));
  const byKey = new Map<string, QueuedPhoto>();
  for (const photo of stored ?? []) byKey.set(photo.key, photo);
  for (const photo of memory.values()) if (photo.inspectionId === inspectionId) byKey.set(photo.key, photo);
  return [...byKey.values()];
}

// ---- sending -------------------------------------------------------------------------------------------------------

// SharePoint takes the pieces of an upload in multiples of 320 KiB.
const PIECE = 320 * 1024 * 10;

// `retry`: worth trying again later (network, SharePoint busy); otherwise it waits for a person. `drop`: the photo is
// no longer wanted (the inspection was ended on another phone).
export class UploadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
    readonly drop = false,
  ) {
    super(message);
    this.name = "UploadError";
  }
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

const retryable = (status: number) => status === 0 || status === 408 || status === 429 || status >= 500;

function nextStart(body: Record<string, unknown>, fallback: number): number {
  const ranges = body.nextExpectedRanges;
  const first = Array.isArray(ranges) && typeof ranges[0] === "string" ? Number(ranges[0].split("-")[0]) : NaN;
  return Number.isFinite(first) ? first : fallback;
}

// Asks the site for the address, sends the photo there in pieces (straight to SharePoint), then has the site check it.
export async function uploadPhoto(photo: QueuedPhoto, onProgress: (fraction: number) => void): Promise<PhotoView> {
  const base = `/api/admin/inspections/${photo.inspectionId}`;
  let res: Response;
  try {
    res = await fetch(`${base}/photos`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: photo.kind, slot: photo.slot, pointId: photo.pointId, sizeBytes: photo.blob.size, takenAt: photo.takenAt }),
    });
  } catch {
    throw new UploadError("Pas de réseau", true);
  }
  const session = await readJson(res);
  if (!res.ok) {
    throw new UploadError(String(session.error ?? "Envoi refusé"), retryable(res.status), session.code === "completed");
  }
  const photoId = String((session.photo as { id: string }).id);
  const uploadUrl = String(session.uploadUrl);

  const total = photo.blob.size;
  let start = 0;
  while (start < total) {
    const end = Math.min(start + PIECE, total) - 1;
    let put: Response;
    try {
      put = await fetch(uploadUrl, { method: "PUT", headers: { "Content-Range": `bytes ${start}-${end}/${total}` }, body: photo.blob.slice(start, end + 1) });
    } catch {
      throw new UploadError("Pas de réseau", true);
    }
    if (put.status === 202 || put.status === 416) start = nextStart(await readJson(put), end + 1);
    else if (put.ok) start = total;
    // 404: the upload address expired; a new one is asked on the next try.
    else throw new UploadError(`SharePoint n'a pas pris la photo (${put.status})`, retryable(put.status) || put.status === 404);
    onProgress(Math.min(1, start / total));
  }

  let confirm: Response;
  try {
    confirm = await fetch(`${base}/photos/${photoId}/confirm`, { method: "POST" });
  } catch {
    throw new UploadError("Pas de réseau", true);
  }
  const confirmed = await readJson(confirm);
  if (!confirm.ok) {
    throw new UploadError(String(confirmed.error ?? "Photo non confirmée"), retryable(confirm.status) || confirm.status === 409, confirmed.code === "completed");
  }
  return confirmed.photo as PhotoView;
}
