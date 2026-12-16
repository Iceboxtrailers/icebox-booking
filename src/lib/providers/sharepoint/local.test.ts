import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { LOCAL_DRIVE_ID, LocalFileStore, SIMULATION_ROUTE } from "@/lib/providers/sharepoint/local";
import { FileStoreError } from "@/lib/providers/sharepoint/types";

let dir = "";
let store: LocalFileStore;
const folder = ["Remorque 3", "2026-11-11 Traiteur Exemple inc. (K7Q2XM)", "Remise"];

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "sharepoint-simule-"));
  store = new LocalFileStore(dir, "TEST_Remorques");
});
after(async () => {
  await rm(dir, { recursive: true, force: true });
});

const tokenOf = (uploadUrl: string) => new URL(uploadUrl, "http://localhost").searchParams.get("jeton")!;
const bytes = (...values: number[]) => new Uint8Array(values);

describe("the simulated SharePoint", () => {
  it("takes a photo in pieces at a pre-authenticated address, like SharePoint", async () => {
    assert.equal(await store.libraryDriveId(), LOCAL_DRIVE_ID);
    const session = await store.createUploadSession(LOCAL_DRIVE_ID, folder, "Remise 01 Avant.jpg");
    assert.ok(session.uploadUrl.startsWith(`${SIMULATION_ROUTE}?jeton=`));
    const token = tokenOf(session.uploadUrl);

    const first = await store.receiveChunk(token, "bytes 0-5/10", bytes(1, 2, 3, 4, 5, 6));
    assert.deepEqual(first, { status: 202, body: { nextExpectedRanges: ["6-"] } });
    const last = await store.receiveChunk(token, "bytes 6-9/10", bytes(7, 8, 9, 10));
    assert.equal(last.status, 201);
    assert.equal(last.body.name, "Remise 01 Avant.jpg");
    assert.equal(last.body.size, 10);

    const item = await store.getItem(LOCAL_DRIVE_ID, [...folder, "Remise 01 Avant.jpg"]);
    assert.equal(item!.size, 10);
    assert.deepEqual([...(await store.download(LOCAL_DRIVE_ID, item!.id))], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(await store.listFiles(), ["Remorque 3/2026-11-11 Traiteur Exemple inc. (K7Q2XM)/Remise/Remise 01 Avant.jpg"]);
  });

  it("replaces a photo taken again under the same name", async () => {
    const token = tokenOf((await store.createUploadSession(LOCAL_DRIVE_ID, folder, "Remise 01 Avant.jpg")).uploadUrl);
    assert.equal((await store.receiveChunk(token, "bytes 0-2/3", bytes(9, 9, 9))).status, 201);
    const item = await store.getItem(LOCAL_DRIVE_ID, [...folder, "Remise 01 Avant.jpg"]);
    assert.deepEqual([...(await store.download(LOCAL_DRIVE_ID, item!.id))], [9, 9, 9]);
  });

  it("refuses a forged address, a piece out of order or of the wrong size", async () => {
    const token = tokenOf((await store.createUploadSession(LOCAL_DRIVE_ID, folder, "Remise 02 Côté gauche.jpg")).uploadUrl);
    const [payload] = token.split(".");
    assert.equal((await store.receiveChunk(`${payload}.forged`, "bytes 0-0/1", bytes(1))).status, 401);
    assert.equal((await store.receiveChunk("nothing", "bytes 0-0/1", bytes(1))).status, 401);
    assert.deepEqual(await store.receiveChunk(token, "bytes 4-5/6", bytes(1, 2)), { status: 416, body: { nextExpectedRanges: ["0-"] } });
    assert.equal((await store.receiveChunk(token, "bytes 0-5/6", bytes(1, 2))).status, 400);
    assert.equal((await store.receiveChunk(token, null, bytes(1, 2))).status, 400);
  });

  it("never writes outside its library", async () => {
    await assert.rejects(store.ensureFolder(LOCAL_DRIVE_ID, ["..", "..", "ailleurs"]), (error: unknown) => error instanceof FileStoreError && error.status === 400);
    await assert.rejects(store.uploadFile(LOCAL_DRIVE_ID, [".."], "x.pdf", bytes(1), "application/pdf"), FileStoreError);
  });

  it("gives the file as its smaller copy, and deletes it", async () => {
    const item = await store.uploadFile(LOCAL_DRIVE_ID, folder, "Remise Signature du client.png", bytes(137, 80, 78, 71), "image/png");
    const copy = await store.thumbnail(LOCAL_DRIVE_ID, item.id, "small");
    assert.equal(copy!.contentType, "image/png");
    await store.deleteItem(LOCAL_DRIVE_ID, item.id);
    assert.equal(await store.getItem(LOCAL_DRIVE_ID, [...folder, "Remise Signature du client.png"]), null);
    assert.equal(await store.thumbnail(LOCAL_DRIVE_ID, item.id, "small"), null);
  });
});
