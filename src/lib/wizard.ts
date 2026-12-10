// The documents step (driving licence + proof of insurance upload) is switched off for now: the client goes
// from the availability step straight to the contract. Set this to true to bring the step back; the page, the
// upload API and the admin panel that shows the files are all still in place.
export const DOCUMENTS_STEP_ENABLED = false;

// Every segment a booking page can have, whether or not the step is shown (traffic reports still recognise
// old "documents" visits).
export const ALL_WIZARD_SEGMENTS = [
  "remorque-dates",
  "disponibilites",
  "documents",
  "contrat",
  "depot",
  "confirmation",
] as const;

export type WizardSegment = (typeof ALL_WIZARD_SEGMENTS)[number];

// Mirrors the STEPS array from the original prototype (prototype-site-location.jsx), minus the documents step
// while it is switched off.
export const WIZARD_STEPS: readonly string[] = [
  "Compte",
  "Remorque et dates",
  "Disponibilités",
  ...(DOCUMENTS_STEP_ENABLED ? ["Documents"] : []),
  "Contrat",
  "Dépôt",
  "Confirmation",
];

export const WIZARD_SEGMENTS: readonly WizardSegment[] = ALL_WIZARD_SEGMENTS.filter(
  (s) => DOCUMENTS_STEP_ENABLED || s !== "documents",
);

// Where the client goes once a trailer and dates are chosen.
export const SEGMENT_AFTER_AVAILABILITY: WizardSegment = DOCUMENTS_STEP_ENABLED ? "documents" : "contrat";

// "Compte" (step 0) happens on /signup + /login, before a reservation exists,
// so pages under /reservation/[id]/<segment> map to step index 1..6.
export function stepIndexForSegment(segment: string): number {
  const i = WIZARD_SEGMENTS.indexOf(segment as WizardSegment);
  return i === -1 ? 0 : i + 1;
}
