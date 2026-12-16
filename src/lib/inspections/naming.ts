// Folder and file names of the inspections in SharePoint, as the owner validated them on 16 December 2026:
//
//   Remorques/                                         the library (TEST_Remorques for the trial)
//   └── Remorque 3/                                    the unit, as named in the console
//       └── 2026-11-11 Traiteur Exemple inc. (K7Q2XM)/ pickup date, client, reference
//           ├── Contrat signé.pdf
//           ├── Remise/  Remise 01 Avant.jpg … Rapport de remise.pdf
//           └── Retour/  Retour 01 Avant.jpg … Rapport de retour.pdf
//
// Pure on purpose: tested on its own.
import { INSPECTION_KIND_LABEL, type InspectionKind, type PhotoAngle } from "./checklist";

// SharePoint refuses " * : < > ? / \ | in a name, a name that starts or ends with a space or ends with a dot, and a
// few reserved names. # and % are allowed there but trip some programs: replaced too.
const FORBIDDEN = /["*:<>?/\\|#%\u0000-\u001f\u007f]/g;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d|desktop\.ini|\.lock)$/i;

// The characters SharePoint refuses replaced, spaces collapsed, cut at `max`: for a part of a name.
function cleanPart(name: string, max: number): string {
  let clean = name.normalize("NFC").replace(/\s+/g, " ").replace(FORBIDDEN, "-").replace(/_vti_/gi, "_vti-").trim();
  if (clean.length > max) clean = clean.slice(0, max).trim();
  return clean;
}

export function sharePointSafe(name: string, max = 80): string {
  const clean = cleanPart(name, max).replace(/^~\$/, "").replace(/[. ]+$/, "").replace(/^[. ]+/, "");
  if (!clean || RESERVED.test(clean)) return clean ? `_${clean}` : "Sans nom";
  return clean;
}

// The site has no booking number: the last 6 characters of the booking's id, in capitals, stand for one.
export function reservationRef(reservationId: string): string {
  return reservationId.slice(-6).toUpperCase();
}

// The company when there is one, otherwise the person.
export function clientLabel(client: { company?: string | null; firstName: string; lastName: string }): string {
  const company = client.company?.trim();
  return company || `${client.firstName} ${client.lastName}`.trim();
}

// "2026-11-11 Traiteur Exemple inc. (K7Q2XM)"
export function rentalFolderName(p: { pickupDay: string; client: string; reservationId: string }): string {
  return sharePointSafe(`${p.pickupDay} ${cleanPart(p.client, 60) || "Client"} (${reservationRef(p.reservationId)})`, 100);
}

// "Remorque 3/2026-11-11 Traiteur Exemple inc. (K7Q2XM)": where both inspections of a rental file their files.
export function rentalFolderPath(trailerName: string, folderName: string): string {
  return `${sharePointSafe(trailerName, 60)}/${folderName}`;
}

export function inspectionFolder(kind: InspectionKind): string {
  return INSPECTION_KIND_LABEL[kind];
}

// The folder of one inspection, as path segments from the library's root.
export function inspectionFolderSegments(rentalFolder: string, kind: InspectionKind): string[] {
  return [...rentalFolder.split("/"), inspectionFolder(kind)];
}

const two = (n: number) => String(n).padStart(2, "0");

export function angleFileName(kind: InspectionKind, angle: PhotoAngle): string {
  return sharePointSafe(`${INSPECTION_KIND_LABEL[kind]} ${two(angle.number)} ${angle.label}.jpg`, 120);
}

export function issueFileName(kind: InspectionKind, seq: number, pointLabel: string): string {
  return sharePointSafe(`${INSPECTION_KIND_LABEL[kind]} Problème ${seq} - ${pointLabel}.jpg`, 120);
}

export function insuranceFileName(kind: InspectionKind): string {
  return `${INSPECTION_KIND_LABEL[kind]} Preuve d'assurance.jpg`;
}

export function extraFileName(kind: InspectionKind, seq: number): string {
  return `${INSPECTION_KIND_LABEL[kind]} Photo libre ${seq}.jpg`;
}

export function signatureFileName(kind: InspectionKind): string {
  return `${INSPECTION_KIND_LABEL[kind]} Signature du client.png`;
}

export function reportFileName(kind: InspectionKind): string {
  return kind === "handover" ? "Rapport de remise.pdf" : "Rapport de retour.pdf";
}

export const CONTRACT_SIGNED_FILE = "Contrat signé.pdf";
export const CONTRACT_UNSIGNED_FILE = "Contrat (non signé).pdf";
