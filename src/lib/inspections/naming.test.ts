import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PHOTO_ANGLES } from "@/lib/inspections/checklist";
import {
  angleFileName,
  clientLabel,
  extraFileName,
  inspectionFolderSegments,
  insuranceFileName,
  issueFileName,
  rentalFolderName,
  rentalFolderPath,
  reportFileName,
  reservationRef,
  sharePointSafe,
  signatureFileName,
} from "@/lib/inspections/naming";

describe("names in SharePoint", () => {
  it("replaces the characters SharePoint refuses", () => {
    const name = sharePointSafe('Traiteur: "Le Gourmet" #1 / Lévis*?|<>%\\');
    assert.doesNotMatch(name, /["*:<>?/\\|#%]/);
    assert.equal(name, "Traiteur- -Le Gourmet- -1 - Lévis-------");
  });

  it("avoids the names SharePoint refuses: empty, reserved, a dot or a space at the end", () => {
    assert.equal(sharePointSafe(""), "Sans nom");
    assert.equal(sharePointSafe("  .  "), "Sans nom");
    assert.equal(sharePointSafe("CON"), "_CON");
    assert.equal(sharePointSafe("Exemple inc. "), "Exemple inc");
    assert.equal(sharePointSafe("~$Fichier"), "Fichier");
    assert.equal(sharePointSafe("a_vti_b"), "a_vti-b");
    assert.equal(sharePointSafe("Deux   espaces\tet\nligne"), "Deux espaces et ligne");
    assert.equal(sharePointSafe("x".repeat(200), 50).length, 50);
  });

  it("names a rental by its pickup day, its client and its reference", () => {
    const reservationId = "cmabcdefghk7q2xm";
    assert.equal(reservationRef(reservationId), "K7Q2XM");
    assert.equal(clientLabel({ company: " Traiteur Exemple inc. ", firstName: "Marie", lastName: "Tremblay" }), "Traiteur Exemple inc.");
    assert.equal(clientLabel({ company: null, firstName: "Marie", lastName: "Tremblay" }), "Marie Tremblay");
    const folder = rentalFolderName({ pickupDay: "2026-11-11", client: "Traiteur Exemple inc.", reservationId });
    assert.equal(folder, "2026-11-11 Traiteur Exemple inc. (K7Q2XM)");
    assert.equal(rentalFolderName({ pickupDay: "2026-11-11", client: "A/B : C", reservationId }), "2026-11-11 A-B - C (K7Q2XM)");
    assert.equal(rentalFolderPath("Remorque 3", folder), "Remorque 3/2026-11-11 Traiteur Exemple inc. (K7Q2XM)");
    assert.deepEqual(inspectionFolderSegments("Remorque 3/2026-11-11 X (K7Q2XM)", "return"), ["Remorque 3", "2026-11-11 X (K7Q2XM)", "Retour"]);
  });

  it("names the files as validated", () => {
    assert.equal(angleFileName("handover", PHOTO_ANGLES[0]), "Remise 01 Avant.jpg");
    assert.equal(angleFileName("return", PHOTO_ANGLES[5]), "Retour 06 Groupe frigorifique.jpg");
    assert.equal(issueFileName("return", 2, "Portes et joints"), "Retour Problème 2 - Portes et joints.jpg");
    assert.equal(insuranceFileName("handover"), "Remise Preuve d'assurance.jpg");
    assert.equal(extraFileName("handover", 3), "Remise Photo libre 3.jpg");
    assert.equal(signatureFileName("handover"), "Remise Signature du client.png");
    assert.equal(reportFileName("handover"), "Rapport de remise.pdf");
    assert.equal(reportFileName("return"), "Rapport de retour.pdf");
  });
});
