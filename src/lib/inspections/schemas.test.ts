import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { MAX_PHOTO_BYTES } from "@/lib/inspections/checklist";
import { depositClaimSchema, inspectionCompleteSchema, inspectionDraftSchema, photoUploadSchema } from "@/lib/inspections/schemas";

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) => schema.safeParse(value).success;

describe("what the phone may send", () => {
  it("takes a photo only in a slot of its kind", () => {
    const base = { sizeBytes: 2_000_000, takenAt: "2026-12-16T14:32:00-05:00" };
    assert.ok(ok(photoUploadSchema, { ...base, kind: "angle", slot: "avant" }));
    assert.ok(ok(photoUploadSchema, { ...base, kind: "insurance", slot: "assurance" }));
    assert.ok(ok(photoUploadSchema, { ...base, kind: "issue", slot: "x-a1b2c3", pointId: "portes" }));
    assert.ok(ok(photoUploadSchema, { ...base, kind: "extra", slot: "x-a1b2c3d4" }));
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "angle", slot: "toit" }), "no such angle");
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "angle", slot: "avant", pointId: "portes" }));
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "issue", slot: "x-a1b2c3" }), "a close-up belongs to a point");
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "issue", slot: "x-a1b2c3", pointId: "toit" }));
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "extra", slot: "avant" }));
    assert.ok(!ok(photoUploadSchema, { ...base, kind: "extra", slot: "x-../../a" }));
    assert.ok(!ok(photoUploadSchema, { kind: "angle", slot: "avant", sizeBytes: MAX_PHOTO_BYTES + 1 }));
    assert.ok(!ok(photoUploadSchema, { kind: "angle", slot: "avant", sizeBytes: 0 }));
  });

  it("keeps the grid to its own points and states, and the readings to their fields", () => {
    assert.ok(ok(inspectionDraftSchema, { checklist: { portes: { state: "issue", note: "Joint déchiré" } } }));
    assert.ok(!ok(inspectionDraftSchema, { checklist: { toit: { state: "ok" } } }));
    assert.ok(!ok(inspectionDraftSchema, { checklist: { portes: { state: "maybe" } } }));
    assert.ok(ok(inspectionDraftSchema, { readings: { temperatureC: -18.5, setpointC: -20, productsKind: "frozen", instructionsGiven: true } }));
    assert.ok(!ok(inspectionDraftSchema, { readings: { temperatureC: 80 } }));
    assert.ok(!ok(inspectionDraftSchema, { readings: { pression: 3 } }));
  });

  it("takes a drawn signature as a PNG only", () => {
    assert.ok(ok(inspectionCompleteSchema, { signerName: "Marie Tremblay", signatureImage: "data:image/png;base64,iVBORw0KGgo=" }));
    assert.ok(!ok(inspectionCompleteSchema, { signatureImage: "data:image/svg+xml;base64,PHN2Zz4=" }));
    assert.ok(!ok(inspectionCompleteSchema, { signatureImage: `data:image/png;base64,${"A".repeat(700_000)}` }));
    assert.ok(ok(inspectionCompleteSchema, { clientAbsentReason: "Livraison, personne sur place" }));
  });

  it("wants a breakdown with an amount claimed", () => {
    assert.ok(ok(depositClaimSchema, { amountCents: 25_000, details: "Poignée de porte : pièce 85 $, main-d'œuvre 1 h 165 $" }));
    assert.ok(!ok(depositClaimSchema, { amountCents: 25_000, details: "" }));
    assert.ok(!ok(depositClaimSchema, { amountCents: 0, details: "Rien du tout" }));
  });
});
