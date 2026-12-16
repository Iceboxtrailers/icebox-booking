-- Trailer inspections at handover and return (src/lib/inspections). Additive only: two new tables, nothing
-- existing is changed. Photos, signatures and reports live in SharePoint; these rows keep their names and links.

-- CreateTable
CREATE TABLE "inspections" (
    "id" TEXT NOT NULL,
    "reservationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "checklist" JSONB NOT NULL DEFAULT '{}',
    "readings" JSONB NOT NULL DEFAULT '{}',
    "notes" TEXT,
    "signerName" TEXT,
    "signedAt" TIMESTAMP(3),
    "clientReserves" TEXT,
    "clientAbsentReason" TEXT,
    "signatureData" TEXT,
    "signatureItemId" TEXT,
    "trailerName" TEXT NOT NULL,
    "trailerSize" TEXT NOT NULL,
    "rentalFolder" TEXT NOT NULL,
    "driveId" TEXT,
    "startedByAdminId" TEXT,
    "completedByAdminId" TEXT,
    "completedAt" TIMESTAMP(3),
    "filingStatus" TEXT NOT NULL DEFAULT 'pending',
    "filingError" TEXT,
    "reportItemId" TEXT,
    "reportUrl" TEXT,
    "contractCopy" TEXT,
    "claimAmountCents" INTEGER,
    "claimDetails" TEXT,
    "claimSentAt" TIMESTAMP(3),
    "observationsUntil" TIMESTAMP(3),
    "clientNotifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inspection_photos" (
    "id" TEXT NOT NULL,
    "inspectionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slot" TEXT NOT NULL,
    "pointId" TEXT,
    "seq" INTEGER,
    "fileName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'uploading',
    "sizeBytes" INTEGER,
    "driveItemId" TEXT,
    "webUrl" TEXT,
    "takenAt" TIMESTAMP(3),
    "uploadedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "inspections_reservationId_kind_key" ON "inspections"("reservationId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_photos_inspectionId_slot_key" ON "inspection_photos"("inspectionId", "slot");

-- CreateIndex
CREATE UNIQUE INDEX "inspection_photos_inspectionId_fileName_key" ON "inspection_photos"("inspectionId", "fileName");

-- AddForeignKey
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "reservations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_inspectionId_fkey" FOREIGN KEY ("inspectionId") REFERENCES "inspections"("id") ON DELETE CASCADE ON UPDATE CASCADE;
