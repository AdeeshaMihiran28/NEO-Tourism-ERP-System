-- Batch 04: immutable PNR import history and structured itinerary data.
-- Additive only; existing raw PNR text, Sales snapshots and Booking records remain unchanged.

CREATE TYPE "PnrImportTarget" AS ENUM ('SALE_PRODUCT', 'BOOKING');
CREATE TYPE "PnrImportStatus" AS ENUM ('APPLIED', 'SUPERSEDED');
CREATE TYPE "PnrPassengerMatchStatus" AS ENUM ('MATCHED', 'REVIEW_REQUIRED', 'MISSING', 'DUPLICATE');
CREATE TYPE "PnrServiceStatus" AS ENUM ('INCLUDED', 'NOT_INCLUDED', 'REQUESTED', 'CONFIRMED', 'UNKNOWN');

CREATE TABLE "PnrImport" (
  "id" UUID NOT NULL,
  "targetType" "PnrImportTarget" NOT NULL,
  "bookingId" UUID,
  "saleSubmissionProductId" UUID,
  "rawText" TEXT NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "parserVersion" TEXT NOT NULL,
  "pnr" TEXT,
  "bookingCreationDate" DATE,
  "status" "PnrImportStatus" NOT NULL DEFAULT 'APPLIED',
  "extraction" JSONB NOT NULL,
  "warnings" JSONB NOT NULL,
  "isCurrent" BOOLEAN NOT NULL DEFAULT true,
  "supersedesId" UUID,
  "importedById" UUID NOT NULL,
  "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PnrImport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PnrImport_target_check" CHECK (
    ("targetType" = 'BOOKING' AND "bookingId" IS NOT NULL AND "saleSubmissionProductId" IS NULL) OR
    ("targetType" = 'SALE_PRODUCT' AND "saleSubmissionProductId" IS NOT NULL AND "bookingId" IS NULL)
  )
);

CREATE TABLE "FlightSegment" (
  "id" UUID NOT NULL,
  "pnrImportId" UUID NOT NULL,
  "sequence" INTEGER NOT NULL,
  "journeyIndex" INTEGER NOT NULL,
  "journeyType" TEXT NOT NULL,
  "identityHash" CHAR(64) NOT NULL,
  "marketingAirlineCode" TEXT NOT NULL,
  "marketingAirlineName" TEXT,
  "operatingCarrierCode" TEXT,
  "operatingCarrierName" TEXT,
  "flightNumber" TEXT NOT NULL,
  "reservationClass" TEXT,
  "cabinClass" TEXT,
  "departureAirportCode" TEXT NOT NULL,
  "departureAirportName" TEXT,
  "departureCity" TEXT,
  "departureCountry" TEXT,
  "departureTimeZone" TEXT,
  "departureLocal" TEXT NOT NULL,
  "departureUtc" TIMESTAMP(3),
  "departureTerminal" TEXT,
  "arrivalAirportCode" TEXT NOT NULL,
  "arrivalAirportName" TEXT,
  "arrivalCity" TEXT,
  "arrivalCountry" TEXT,
  "arrivalTimeZone" TEXT,
  "arrivalLocal" TEXT NOT NULL,
  "arrivalUtc" TIMESTAMP(3),
  "arrivalTerminal" TEXT,
  "durationMinutes" INTEGER,
  "layoverMinutes" INTEGER,
  "overnightDayOffset" INTEGER,
  "reservationStatus" TEXT,
  "bookedSeats" INTEGER,
  "aircraft" TEXT,
  "baggageStatus" "PnrServiceStatus" NOT NULL DEFAULT 'UNKNOWN',
  "baggageAllowance" TEXT,
  "handBaggage" TEXT,
  "meal" TEXT,
  "additionalServices" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FlightSegment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "PnrImportPassenger" (
  "id" UUID NOT NULL,
  "pnrImportId" UUID NOT NULL,
  "sequence" INTEGER NOT NULL,
  "title" TEXT,
  "firstName" TEXT NOT NULL,
  "middleName" TEXT,
  "lastName" TEXT NOT NULL,
  "passengerType" "PassengerType" NOT NULL,
  "matchStatus" "PnrPassengerMatchStatus" NOT NULL,
  "matchedBookingPassengerId" UUID,
  "matchedSalePassengerId" UUID,
  "warnings" JSONB NOT NULL,
  CONSTRAINT "PnrImportPassenger_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PnrImport_dedupeKey_key" ON "PnrImport"("dedupeKey");
CREATE INDEX "PnrImport_bookingId_isCurrent_importedAt_idx" ON "PnrImport"("bookingId", "isCurrent", "importedAt");
CREATE INDEX "PnrImport_saleSubmissionProductId_isCurrent_importedAt_idx" ON "PnrImport"("saleSubmissionProductId", "isCurrent", "importedAt");
CREATE INDEX "PnrImport_pnr_importedAt_idx" ON "PnrImport"("pnr", "importedAt");
CREATE INDEX "PnrImport_supersedesId_idx" ON "PnrImport"("supersedesId");
CREATE UNIQUE INDEX "FlightSegment_pnrImportId_identityHash_key" ON "FlightSegment"("pnrImportId", "identityHash");
CREATE INDEX "FlightSegment_pnrImportId_sequence_idx" ON "FlightSegment"("pnrImportId", "sequence");
CREATE INDEX "FlightSegment_marketingAirlineCode_flightNumber_idx" ON "FlightSegment"("marketingAirlineCode", "flightNumber");
CREATE INDEX "FlightSegment_departureUtc_arrivalUtc_idx" ON "FlightSegment"("departureUtc", "arrivalUtc");
CREATE UNIQUE INDEX "PnrImportPassenger_pnrImportId_sequence_key" ON "PnrImportPassenger"("pnrImportId", "sequence");
CREATE INDEX "PnrImportPassenger_matchedBookingPassengerId_idx" ON "PnrImportPassenger"("matchedBookingPassengerId");
CREATE INDEX "PnrImportPassenger_matchedSalePassengerId_idx" ON "PnrImportPassenger"("matchedSalePassengerId");

ALTER TABLE "PnrImport" ADD CONSTRAINT "PnrImport_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PnrImport" ADD CONSTRAINT "PnrImport_saleSubmissionProductId_fkey" FOREIGN KEY ("saleSubmissionProductId") REFERENCES "SaleSubmissionProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PnrImport" ADD CONSTRAINT "PnrImport_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PnrImport" ADD CONSTRAINT "PnrImport_supersedesId_fkey" FOREIGN KEY ("supersedesId") REFERENCES "PnrImport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FlightSegment" ADD CONSTRAINT "FlightSegment_pnrImportId_fkey" FOREIGN KEY ("pnrImportId") REFERENCES "PnrImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PnrImportPassenger" ADD CONSTRAINT "PnrImportPassenger_pnrImportId_fkey" FOREIGN KEY ("pnrImportId") REFERENCES "PnrImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PnrImportPassenger" ADD CONSTRAINT "PnrImportPassenger_matchedBookingPassengerId_fkey" FOREIGN KEY ("matchedBookingPassengerId") REFERENCES "Passenger"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PnrImportPassenger" ADD CONSTRAINT "PnrImportPassenger_matchedSalePassengerId_fkey" FOREIGN KEY ("matchedSalePassengerId") REFERENCES "SaleSubmissionPassenger"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt") VALUES
  (gen_random_uuid(), 'pnr.convert', 'Preview and validate PNR text', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'pnr.apply_sale', 'Apply reviewed PNR data to an editable Sales Payment Card', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'pnr.apply_booking', 'Apply reviewed PNR data to an authorized Booking Folder', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER', 'SALES', 'OPERATIONS')
  AND permission."code" = 'pnr.convert'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER', 'SALES')
  AND permission."code" = 'pnr.apply_sale'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER', 'OPERATIONS')
  AND permission."code" = 'pnr.apply_booking'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
