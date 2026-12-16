import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { PHOTO_ANGLES, pointsFor, type Checklist } from "@/lib/inspections/checklist";
import { renderInspectionReport, whenInQuebec, type ReportInput } from "@/lib/inspections/report-pdf";
import { readPdfPages, readPdfText } from "@/test-support/pdf-text";

// A 1 x 1 PNG: enough to be a valid photo for the PDF.
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));

const allOk = (size: string): Checklist => Object.fromEntries(pointsFor(size).map((p) => [p.id, { state: "ok" as const }]));

function input(overrides: Partial<ReportInput> = {}): ReportInput {
  return {
    kind: "handover",
    trailer: { name: "Remorque 3", size: "6x12", plate: "RX12345" },
    client: { label: "Traiteur Exemple inc.", email: "marie@example.com", phone: "418-555-0100" },
    reservation: { ref: "K7Q2XM", pickupDay: "2026-12-16", returnDay: "2026-12-20", transport: "Cueillette à l'entrepôt" },
    inspector: "emile",
    completedAt: new Date("2026-12-16T19:32:00Z"),
    checklist: { ...allOk("6x12"), carrosserie: { state: "issue", note: "Égratignure de 10 cm sous la porte" } },
    readings: { setpointC: 2, temperatureC: 3.5, productsKind: "refrigerated", products: "Plats cuisinés", instructionsGiven: true, accessories: "Rampe" },
    notes: "Client pressé.\nRemorque lavée la veille.",
    handover: null,
    signature: { signerName: "Marie Tremblay", signedAt: new Date("2026-12-16T19:31:00Z"), image: PNG, reserves: "Égratignure déjà là" },
    clientAbsentReason: null,
    angles: PHOTO_ANGLES.map((angle) => ({ angle, photo: { caption: angle.label, bytes: PNG }, handoverPhoto: null })),
    issuePhotos: [{ caption: "Problème 1 — Carrosserie", bytes: PNG }],
    insurancePhoto: { caption: "Preuve d'assurance", bytes: PNG },
    extraPhotos: [{ caption: "Photo libre 1", bytes: null }],
    ...overrides,
  };
}

describe("the inspection report", () => {
  it("dates in Québec time, in words", () => {
    assert.equal(whenInQuebec(new Date("2026-12-16T19:32:00Z")), "16 décembre 2026 à 14 h 32");
    assert.equal(whenInQuebec(new Date("2026-07-01T04:05:00Z")), "1 juillet 2026 à 0 h 05");
  });

  it("is the handover sheet of annex A, with the grid, the signature and the photos", async () => {
    const bytes = await renderInspectionReport(input());
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getTitle(), "Rapport de remise – Remorque 3 – Traiteur Exemple inc.");
    const pages = await readPdfPages(bytes);
    const text = pages.join("\n");
    for (const phrase of [
      "Rapport de remise — Remorque 3",
      "Inspection faite par emile le 16 décembre 2026 à 14 h 32.",
      "Réf. K7Q2XM",
      "Fiche de remise (annexe A du contrat)",
      "RX12345",
      "Égratignure de 10 cm sous la porte",
      "Marie Tremblay",
      "Égratignure déjà là",
      "Photos imposées",
      "Preuve d'assurance du locataire",
      "Photo non disponible",
      "Client pressé.",
      "Remorque lavée la veille.",
    ]) {
      assert.ok(text.includes(phrase), phrase);
    }
    pages.forEach((page, i) => assert.ok(page.endsWith(`${i + 1} / ${pages.length}`), `page ${i + 1} number`));
  });

  it("never leaves a photo heading alone at the bottom of a page", async () => {
    const sections: [string, string][] = [
      ["Photos imposées", "Avant"],
      ["Photos des problèmes", "Problème 1 — Carrosserie"],
      ["Preuve d'assurance du locataire", "Preuve d'assurance"],
      ["Autres photos", "Photo libre 1"],
    ];
    // Longer and longer notes move the photos down the pages, by a line at a time.
    for (let lines = 0; lines <= 24; lines++) {
      const notes = lines ? Array.from({ length: lines }, (_, i) => `Note ${i + 1}`).join("\n") : null;
      const drawn = await readPdfText(await renderInspectionReport(input({ notes })));
      for (const [heading, caption] of sections) {
        const title = drawn.find((piece) => piece.text === heading);
        const first = drawn.find((piece) => piece.text === caption);
        assert.ok(title && first, `${heading} (${lines} lines of notes)`);
        assert.equal(title.page, first.page, `${heading} on the page of its first photo (${lines} lines of notes)`);
      }
    }
  });

  it("puts the return beside the handover, new damage first", async () => {
    const handoverChecklist = { ...allOk("6x12"), carrosserie: { state: "issue" as const, note: "Égratignure" } };
    const bytes = await renderInspectionReport(
      input({
        kind: "return",
        checklist: { ...handoverChecklist, portes: { state: "issue", note: "Poignée arrachée" } },
        readings: { temperatureC: 4 },
        handover: { checklist: handoverChecklist, readings: { setpointC: 2 }, completedAt: new Date("2026-12-16T19:32:00Z") },
        signature: null,
        insurancePhoto: null,
        angles: PHOTO_ANGLES.map((angle) => ({ angle, photo: { caption: angle.label, bytes: PNG }, handoverPhoto: { caption: angle.label, bytes: PNG } })),
      }),
    );
    const text = (await readPdfPages(bytes)).join("\n");
    for (const phrase of [
      "Rapport de retour — Remorque 3",
      "Résultat du retour",
      "Nouveaux dommages",
      "Poignée arrachée",
      "Déjà présent à la remise",
      "Remise du 16 décembre 2026 à 14 h 32",
      "Photos : remise | retour",
      "Non signé (la signature est facultative au retour).",
    ]) {
      assert.ok(text.includes(phrase), phrase);
    }
  });
});
