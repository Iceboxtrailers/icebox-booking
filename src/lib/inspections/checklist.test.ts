import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CHECKLIST_POINTS,
  PHOTO_ANGLES,
  compareChecklists,
  missingForCompletion,
  newDamages,
  pointById,
  pointHint,
  pointsFor,
  type Checklist,
  type CompletionInput,
  type PhotoState,
} from "@/lib/inspections/checklist";

const angles = (status = "uploaded"): PhotoState[] => PHOTO_ANGLES.map((a) => ({ kind: "angle", slot: a.id, pointId: null, status }));
const allOk = (size: string): Checklist => Object.fromEntries(pointsFor(size).map((p) => [p.id, { state: "ok" as const }]));
const insurance: PhotoState = { kind: "insurance", slot: "assurance", pointId: null, status: "uploaded" };

const handover = (overrides: Partial<CompletionInput> = {}): CompletionInput => ({
  kind: "handover",
  trailerSize: "5x10",
  checklist: allOk("5x10"),
  readings: { setpointC: 2, productsKind: "refrigerated", instructionsGiven: true },
  photos: [...angles(), insurance],
  signerName: "Marie Tremblay",
  hasSignature: true,
  ...overrides,
});

const messages = (input: CompletionInput) => missingForCompletion(input).map((m) => m.message);

describe("the inspection's points", () => {
  it("has 8 photos in the validated order and 12 points, point 10 only on a 6x12", () => {
    assert.deepEqual(
      PHOTO_ANGLES.map((a) => a.id),
      ["avant", "gauche", "arriere", "droite", "interieur", "frigo", "attelage", "pneus"],
    );
    assert.equal(CHECKLIST_POINTS.length, 12);
    assert.equal(pointsFor("5x10").length, 11);
    assert.equal(pointsFor("6x12").length, 12);
    assert.ok(!pointsFor("5x10").some((p) => p.id === "marche"));
  });

  it("adds the breakaway cable and the electric brakes to the hitch of a 6x12", () => {
    const hitch = pointById("attelage")!;
    assert.match(pointHint(hitch, "6x12"), /câble de freinage d'urgence et freins électriques/);
    assert.doesNotMatch(pointHint(hitch, "5x10"), /câble/);
  });
});

describe("what keeps an inspection from ending", () => {
  it("lets a complete handover end", () => {
    assert.deepEqual(missingForCompletion(handover()), []);
  });

  it("asks for each imposed photo, and waits for the ones SharePoint has not received", () => {
    const photos = [...angles().slice(0, 6), { ...angles()[6], status: "uploading" }, insurance];
    const missing = messages(handover({ photos }));
    assert.deepEqual(missing, ["Photo 7 « Attelage » pas encore reçue par SharePoint", "Photo 8 « Pneus » à prendre"]);
  });

  it("waits for the other photos still on their way", () => {
    const photos = [...angles(), insurance, { kind: "extra", slot: "x-abcdef", pointId: null, status: "uploading" }];
    assert.deepEqual(messages(handover({ photos })), ["1 autre photo pas encore reçue par SharePoint"]);
  });

  it("wants every point answered, and a problem described with a close-up", () => {
    const checklist = allOk("6x12");
    delete checklist.marche;
    checklist.portes = { state: "issue", note: "" };
    const missing = messages(handover({ trailerSize: "6x12", checklist }));
    assert.deepEqual(missing, [
      "Point 2 « Portes et joints » : décrivez le problème",
      "Point 2 « Portes et joints » : une photo de près du problème",
      "Point 10 « Marche et pattes » : OK, Problème ou S.O. ?",
    ]);
    checklist.marche = { state: "na" };
    checklist.portes = { state: "issue", note: "Joint déchiré en bas à gauche" };
    const closeUp: PhotoState = { kind: "issue", slot: "x-a1b2c3", pointId: "portes", status: "uploaded" };
    assert.deepEqual(missingForCompletion(handover({ trailerSize: "6x12", checklist, photos: [...angles(), insurance, closeUp] })), []);
  });

  it("asks at the handover for the setpoint, the products and the instructions (the temperature is optional)", () => {
    assert.deepEqual(messages(handover({ readings: {} })), [
      "Consigne (°C) à inscrire",
      "Produits réfrigérés ou congelés ?",
      "Consignes remises au client : oui ou non ?",
    ]);
    assert.deepEqual(messages(handover({ readings: { setpointC: 0, productsKind: "frozen", instructionsGiven: false } })), []);
  });

  it("wants the proof of insurance and the signature, unless the client is absent with a reason", () => {
    assert.deepEqual(messages(handover({ photos: angles(), signerName: "", hasSignature: false })), [
      "Photo de la preuve d'assurance du locataire",
      "Signature du client, ou « Client absent » avec un motif",
    ]);
    assert.deepEqual(messages(handover({ signerName: "Marie Tremblay", hasSignature: false })), ["Signature du client, ou « Client absent » avec un motif"]);
    assert.deepEqual(messages(handover({ photos: angles(), signerName: null, hasSignature: false, clientAbsentReason: "Livraison sans personne sur place" })), []);
    assert.equal(messages(handover({ photos: angles(), hasSignature: false, signerName: null, clientAbsentReason: "ok" })).length, 2, "a reason of 2 letters is no reason");
  });

  it("lets a return end with its photos and grid alone: no readings, insurance or signature", () => {
    assert.deepEqual(missingForCompletion({ kind: "return", trailerSize: "5x10", checklist: allOk("5x10"), readings: {}, photos: angles() }), []);
  });
});

describe("the return compared with the handover", () => {
  const before: Checklist = {
    carrosserie: { state: "issue", note: "Égratignure côté gauche" },
    portes: { state: "ok" },
    pneus: { state: "issue", note: "Usé" },
    feux: { state: "ok" },
    interieur: { state: "ok" },
  };
  const after: Checklist = {
    carrosserie: { state: "issue", note: "Égratignure côté gauche" },
    portes: { state: "issue", note: "Poignée cassée" },
    pneus: { state: "ok" },
    feux: { state: "na" },
    interieur: { state: "ok" },
  };

  it("tells a new damage from one already noted at the handover (article 7)", () => {
    const change = Object.fromEntries(compareChecklists(before, after, "5x10").map((c) => [c.point.id, c.change]));
    assert.equal(change.carrosserie, "already_present");
    assert.equal(change.portes, "new_damage");
    assert.equal(change.pneus, "resolved");
    assert.equal(change.feux, "changed");
    assert.equal(change.interieur, "same");
    assert.deepEqual(
      newDamages(before, after, "5x10").map((c) => [c.point.id, c.return?.note]),
      [["portes", "Poignée cassée"]],
    );
  });

  it("counts every problem as new when there is no handover inspection to compare with", () => {
    assert.deepEqual(
      newDamages(null, after, "5x10").map((c) => c.point.id),
      ["carrosserie", "portes"],
    );
  });
});
