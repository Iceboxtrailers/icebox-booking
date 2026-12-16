// What the console shows of an inspection, as plain data: the server builds it (view.ts), the phone's pages read it.
import type { Checklist, InspectionKind, Readings } from "./checklist";

export type PhotoView = {
  id: string;
  kind: string;
  slot: string;
  pointId: string | null;
  seq: number | null;
  fileName: string;
  status: string;
  // Smaller copies through the console (the version changes when a photo is taken again).
  small: string | null;
  large: string | null;
  webUrl: string | null;
};

export type InspectionView = {
  id: string;
  kind: InspectionKind;
  status: string;
  trailerName: string;
  trailerSize: string;
  rentalFolder: string;
  checklist: Checklist;
  readings: Readings;
  notes: string | null;
  signerName: string | null;
  signedAt: string | null;
  clientReserves: string | null;
  clientAbsentReason: string | null;
  completedAt: string | null;
  completedBy: string | null;
  filingStatus: string;
  filingError: string | null;
  hasReport: boolean;
  reportWebUrl: string | null;
  contractCopy: string | null;
  claim: { amountCents: number; details: string; sentAt: string; observationsUntil: string | null } | null;
  clientNotifiedAt: string | null;
  photos: PhotoView[];
};

export type FlowView = {
  inspection: InspectionView;
  handover: InspectionView | null;
  reservation: {
    id: string;
    ref: string;
    status: string;
    clientLabel: string;
    clientName: string;
    clientEmail: string;
    clientPhone: string;
    pickupDay: string | null;
    returnDay: string | null;
    pickupTime: string | null;
    returnTime: string | null;
    transport: string;
    hasContract: boolean;
    contractSigned: boolean;
    depositStatus: string;
    depositAmount: number;
    depositExpiresAt: string | null;
  };
  // The return's decision on the deposit (the "Inspection au retour" sheet): pending | issue | accepted.
  decision: { status: string; deadline: string | null } | null;
};
