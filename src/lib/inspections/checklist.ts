// What an inspection of a trailer checks, at the handover ("remise") and at the return ("retour"), as the owner
// validated it on 16 December 2026: 8 photos at set angles, a checklist of 12 points taken from annex A of the
// contract, a few readings and the client's signature. Pure on purpose (no database): the pages, the server and the
// PDF report all read it, and it is tested on its own.

export const INSPECTION_KINDS = ["handover", "return"] as const;
export type InspectionKind = (typeof INSPECTION_KINDS)[number];

export const INSPECTION_KIND_LABEL: Record<InspectionKind, string> = { handover: "Remise", return: "Retour" };

export function isInspectionKind(value: unknown): value is InspectionKind {
  return value === "handover" || value === "return";
}

// ---- photos ------------------------------------------------------------------------------------------------

export type PhotoAngle = { id: string; number: number; label: string; hint: string };

// In this order, at the handover as at the return; an inspection cannot end without all eight.
export const PHOTO_ANGLES: readonly PhotoAngle[] = [
  { id: "avant", number: 1, label: "Avant", hint: "Remorque entière vue de l'avant, timon et attelage visibles" },
  { id: "gauche", number: 2, label: "Côté gauche", hint: "Côté conducteur en entier, roues comprises" },
  { id: "arriere", number: 3, label: "Arrière", hint: "Portes fermées, feux et plaque visibles" },
  { id: "droite", number: 4, label: "Côté droit", hint: "Côté passager en entier, roues comprises" },
  { id: "interieur", number: 5, label: "Intérieur", hint: "Portes ouvertes : plancher, murs et plafond" },
  { id: "frigo", number: 6, label: "Groupe frigorifique", hint: "L'unité, avec l'affichage de la température lisible" },
  { id: "attelage", number: 7, label: "Attelage", hint: "De près : coupleur, chaînes, fiche de branchement" },
  { id: "pneus", number: 8, label: "Pneus", hint: "De près, le pneu le plus usé" },
];

export function angleById(id: string): PhotoAngle | undefined {
  return PHOTO_ANGLES.find((angle) => angle.id === id);
}

export const PHOTO_KINDS = ["angle", "issue", "insurance", "extra"] as const;
export type PhotoKind = (typeof PHOTO_KINDS)[number];

// Besides the eight angles: close-ups of problems, the proof of insurance and free photos, at most this many.
export const MAX_OTHER_PHOTOS = 20;
// The insurance photo has its own slot; close-ups and free photos get a key chosen by the phone, "x-" + letters.
export const INSURANCE_SLOT = "assurance";
export const OTHER_SLOT_PATTERN = /^x-[a-z0-9]{6,40}$/;
// A photo larger than this is refused (a full-resolution phone photo with its banner is 2 to 6 MB).
export const MAX_PHOTO_BYTES = 30 * 1024 * 1024;

// ---- checklist ---------------------------------------------------------------------------------------------

export type ChecklistPoint = { id: string; number: number; label: string; hint: string; only6x12?: true };

export const CHECKLIST_POINTS: readonly ChecklistPoint[] = [
  { id: "carrosserie", number: 1, label: "Carrosserie", hint: "Panneaux, coins, bas de caisse : bosses, égratignures, perforations" },
  { id: "portes", number: 2, label: "Portes et joints", hint: "Charnières, poignées, verrous, joints d'étanchéité, fermeture complète" },
  { id: "interieur", number: 3, label: "Intérieur", hint: "Plancher, murs, plafond : coupures, taches, humidité" },
  { id: "equipements", number: 4, label: "Équipements intérieurs", hint: "Rails de suspension, éclairage LED, drain, valve de décompression" },
  { id: "frigo", number: 5, label: "Groupe frigorifique", hint: "Démarre, refroidit, affichage lisible, aucun bruit anormal" },
  { id: "cordon", number: 6, label: "Cordon et prise", hint: "Cordon 120 V et fiche en bon état, broche de mise à la terre intacte" },
  { id: "pneus", number: 7, label: "Pneus et roues", hint: "Usure, coupures, gonflage à l'œil, écrous en place" },
  { id: "feux", number: 8, label: "Feux", hint: "Freins, clignotants, position, plaque éclairée (remorque branchée au véhicule)" },
  { id: "attelage", number: 9, label: "Attelage", hint: "Coupleur et loquet, chaînes de sécurité, fiche de branchement" },
  { id: "marche", number: 10, label: "Marche et pattes", hint: "Marche, pattes stabilisatrices, emplacement avant de la génératrice", only6x12: true },
  { id: "proprete", number: 11, label: "Propreté et odeurs", hint: "Intérieur vidé, propre, sans odeur ; extérieur sans boue excessive" },
  { id: "plaque", number: 12, label: "Plaque et accessoires", hint: "Plaque d'immatriculation en place ; accessoires remis, en liste libre" },
];

// Point 10 is only on a 6x12 (the 5x10 has no step, legs or generator spot).
export function pointsFor(trailerSize: string): ChecklistPoint[] {
  return CHECKLIST_POINTS.filter((point) => !point.only6x12 || trailerSize === "6x12");
}

export function pointById(id: string): ChecklistPoint | undefined {
  return CHECKLIST_POINTS.find((point) => point.id === id);
}

// The 6x12 has two axles with electric brakes and a breakaway cable: the hitch check says so.
export function pointHint(point: ChecklistPoint, trailerSize: string): string {
  if (point.id === "attelage" && trailerSize === "6x12") {
    return `${point.hint} ; câble de freinage d'urgence et freins électriques`;
  }
  return point.hint;
}

export const POINT_STATES = ["ok", "issue", "na"] as const;
export type PointState = (typeof POINT_STATES)[number];
export const POINT_STATE_LABEL: Record<PointState, string> = { ok: "OK", issue: "Problème", na: "S.O." };

export type ChecklistEntry = { state: PointState; note?: string };
export type Checklist = Record<string, ChecklistEntry>;

// ---- readings ----------------------------------------------------------------------------------------------

export const PRODUCT_KINDS = ["refrigerated", "frozen"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
export const PRODUCT_KIND_LABEL: Record<ProductKind, string> = { refrigerated: "Réfrigérés", frozen: "Congelés" };

export type Readings = {
  // The temperature the unit shows, at the handover and at the return (when the unit runs).
  temperatureC?: number | null;
  // Handover only: the setpoint ("Consigne" in annex A), the products, whether the instructions were given.
  setpointC?: number | null;
  products?: string | null;
  productsKind?: ProductKind | null;
  instructionsGiven?: boolean | null;
  // Point 12: the accessories handed over, as a free list.
  accessories?: string | null;
};

// ---- what is still missing before "Terminer" -----------------------------------------------------------------

export type CompletionStep = "photos" | "grille" | "releves" | "signature";

export type PhotoState = { kind: string; slot: string; pointId: string | null; status: string };

export type CompletionInput = {
  kind: InspectionKind;
  trailerSize: string;
  checklist: Checklist;
  readings: Readings;
  photos: PhotoState[];
  // At the end: who signed (and whether a signature image comes with it), or why the client could not.
  signerName?: string | null;
  hasSignature?: boolean;
  clientAbsentReason?: string | null;
};

export type Missing = { step: CompletionStep; message: string };

const filled = (text: string | null | undefined, min = 1) => (text ?? "").trim().length >= min;

// Everything that keeps the inspection from ending, in the order of the steps on the phone. Empty: it can end.
export function missingForCompletion(input: CompletionInput): Missing[] {
  const missing: Missing[] = [];
  const uploaded = (photo: PhotoState) => photo.status === "uploaded";

  for (const angle of PHOTO_ANGLES) {
    const photo = input.photos.find((p) => p.kind === "angle" && p.slot === angle.id);
    if (!photo) missing.push({ step: "photos", message: `Photo ${angle.number} « ${angle.label} » à prendre` });
    else if (!uploaded(photo)) missing.push({ step: "photos", message: `Photo ${angle.number} « ${angle.label} » pas encore reçue par SharePoint` });
  }
  const waiting = input.photos.filter((p) => p.kind !== "angle" && !uploaded(p)).length;
  if (waiting > 0) {
    missing.push({
      step: "photos",
      message: waiting === 1 ? "1 autre photo pas encore reçue par SharePoint" : `${waiting} autres photos pas encore reçues par SharePoint`,
    });
  }

  for (const point of pointsFor(input.trailerSize)) {
    const entry = input.checklist[point.id];
    const name = `Point ${point.number} « ${point.label} »`;
    if (!entry) {
      missing.push({ step: "grille", message: `${name} : OK, Problème ou S.O. ?` });
      continue;
    }
    if (entry.state !== "issue") continue;
    if (!filled(entry.note, 3)) missing.push({ step: "grille", message: `${name} : décrivez le problème` });
    if (!input.photos.some((p) => p.kind === "issue" && p.pointId === point.id && uploaded(p))) {
      missing.push({ step: "grille", message: `${name} : une photo de près du problème` });
    }
  }

  if (input.kind === "handover") {
    const r = input.readings;
    if (typeof r.setpointC !== "number") missing.push({ step: "releves", message: "Consigne (°C) à inscrire" });
    if (!r.productsKind) missing.push({ step: "releves", message: "Produits réfrigérés ou congelés ?" });
    if (typeof r.instructionsGiven !== "boolean") missing.push({ step: "releves", message: "Consignes remises au client : oui ou non ?" });
  }

  const absent = filled(input.clientAbsentReason, 3);
  if (input.kind === "handover" && !absent) {
    const insurance = input.photos.find((p) => p.kind === "insurance");
    if (!insurance || !uploaded(insurance)) {
      missing.push({ step: "releves", message: "Photo de la preuve d'assurance du locataire" });
    }
    if (!filled(input.signerName, 2) || !input.hasSignature) {
      missing.push({ step: "signature", message: "Signature du client, ou « Client absent » avec un motif" });
    }
  }
  return missing;
}

// ---- comparison of the return with the handover ---------------------------------------------------------------

export type PointChange = "new_damage" | "already_present" | "resolved" | "changed" | "same";

export type PointComparison = {
  point: ChecklistPoint;
  handover: ChecklistEntry | null;
  return: ChecklistEntry | null;
  change: PointChange;
};

// Point by point. A problem at the return that was not one at the handover is a new damage (also when there is no
// handover to compare with: the owner decides). Damage noted at the handover is excluded (article 7): "already present".
export function compareChecklists(handover: Checklist | null, returned: Checklist, trailerSize: string): PointComparison[] {
  return pointsFor(trailerSize).map((point) => {
    const before = handover?.[point.id] ?? null;
    const after = returned[point.id] ?? null;
    let change: PointChange = "same";
    if (after?.state === "issue") change = before?.state === "issue" ? "already_present" : "new_damage";
    else if (before?.state === "issue" && after) change = "resolved";
    else if (before && after && before.state !== after.state) change = "changed";
    return { point, handover: before, return: after, change };
  });
}

export function newDamages(handover: Checklist | null, returned: Checklist, trailerSize: string): PointComparison[] {
  return compareChecklists(handover, returned, trailerSize).filter((c) => c.change === "new_damage");
}

export const POINT_CHANGE_LABEL: Record<PointChange, string> = {
  new_damage: "Nouveau dommage",
  already_present: "Déjà présent à la remise",
  resolved: "Réglé depuis la remise",
  changed: "Changé",
  same: "",
};

// "-18,5 °C": a temperature as the screens and the reports write it.
export function degreesText(value: number | null | undefined): string {
  return typeof value === "number" ? `${value.toLocaleString("fr-CA", { maximumFractionDigits: 1 })} °C` : "—";
}
