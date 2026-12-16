// What the phone may send about an inspection, checked before anything is stored.
import { z } from "zod";
import {
  CHECKLIST_POINTS,
  INSURANCE_SLOT,
  MAX_PHOTO_BYTES,
  OTHER_SLOT_PATTERN,
  PHOTO_ANGLES,
  PHOTO_KINDS,
  POINT_STATES,
  PRODUCT_KINDS,
} from "./checklist";

const pointIds = CHECKLIST_POINTS.map((point) => point.id) as [string, ...string[]];
const angleIds = PHOTO_ANGLES.map((angle) => angle.id);

const temperature = z.number().min(-60, "Température invalide").max(60, "Température invalide").nullable().optional();

export const checklistSchema = z
  .partialRecord(
    z.enum(pointIds),
    z.object({
      state: z.enum(POINT_STATES),
      note: z.string().trim().max(1000, "Note trop longue").optional(),
    }),
  )
  .default({});

export const readingsSchema = z
  .object({
    temperatureC: temperature,
    setpointC: temperature,
    products: z.string().trim().max(200, "Produits : 200 caractères au plus").nullable().optional(),
    productsKind: z.enum(PRODUCT_KINDS).nullable().optional(),
    instructionsGiven: z.boolean().nullable().optional(),
    accessories: z.string().trim().max(500, "Accessoires : 500 caractères au plus").nullable().optional(),
  })
  .strict();

export const inspectionDraftSchema = z.object({
  checklist: checklistSchema.optional(),
  readings: readingsSchema.optional(),
  notes: z.string().trim().max(2000, "Notes : 2 000 caractères au plus").nullable().optional(),
});

export const inspectionStartSchema = z.object({
  reservationId: z.string().min(1),
  kind: z.enum(["handover", "return"]),
});

export const photoUploadSchema = z
  .object({
    kind: z.enum(PHOTO_KINDS),
    slot: z.string().min(1).max(60),
    pointId: z.enum(pointIds).nullable().optional(),
    sizeBytes: z.number().int().min(1).max(MAX_PHOTO_BYTES, "Photo trop lourde"),
    takenAt: z.iso.datetime({ offset: true }).optional(),
  })
  .refine(
    (p) =>
      (p.kind === "angle" && angleIds.includes(p.slot) && !p.pointId) ||
      (p.kind === "insurance" && p.slot === INSURANCE_SLOT && !p.pointId) ||
      (p.kind === "issue" && OTHER_SLOT_PATTERN.test(p.slot) && Boolean(p.pointId)) ||
      (p.kind === "extra" && OTHER_SLOT_PATTERN.test(p.slot) && !p.pointId),
    { message: "Photo invalide" },
  );

// A PNG drawn on the phone, as a data URL: a signature is a few dozen KB.
const signatureImage = z
  .string()
  .max(600_000, "Signature trop lourde")
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, "Signature invalide");

export const inspectionCompleteSchema = z.object({
  signerName: z.string().trim().max(120).nullable().optional(),
  signatureImage: signatureImage.nullable().optional(),
  clientReserves: z.string().trim().max(2000).nullable().optional(),
  clientAbsentReason: z.string().trim().max(500).nullable().optional(),
  // Handover: the same departure checks as the booking sheet.
  waiveDeposit: z.boolean().optional(),
  acknowledgeDepositExpiry: z.boolean().optional(),
});

export const depositClaimSchema = z.object({
  amountCents: z.number().int().min(1, "Montant invalide"),
  details: z.string().trim().min(5, "Détaillez le décompte").max(4000, "Décompte trop long"),
});
