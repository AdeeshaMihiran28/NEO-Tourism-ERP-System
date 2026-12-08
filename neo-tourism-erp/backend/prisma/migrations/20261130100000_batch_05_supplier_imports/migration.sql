-- Batch 05: reviewed supplier imports, private source attachments and e-tickets.
-- Additive only; existing Sales, Booking, finance and finalized Reply data are unchanged.

ALTER TYPE "BookingReferenceType" ADD VALUE IF NOT EXISTS 'IBE_REFERENCE';
ALTER TYPE "BookingDocumentCategory" ADD VALUE IF NOT EXISTS 'SUPPLIER_INVOICE';

CREATE TYPE "SupplierImportSource" AS ENUM ('PASTED_TEXT', 'EML', 'FILE_UPLOAD');
CREATE TYPE "SupplierImportStatus" AS ENUM (
  'PENDING_REVIEW', 'MATCHED', 'UNMATCHED', 'CONFLICT_DETECTED',
  'APPROVED', 'IMPORTED', 'REJECTED', 'FAILED', 'DUPLICATE'
);
CREATE TYPE "SupplierImportAttachmentKind" AS ENUM (
  'ORIGINAL_EMAIL', 'BOOKING_CONFIRMATION', 'E_TICKET', 'SUPPLIER_INVOICE', 'OTHER'
);
CREATE TYPE "ETicketStatus" AS ENUM ('ISSUED', 'VOIDED', 'CANCELLED', 'REPLACED', 'UNKNOWN');

CREATE TABLE "SupplierImport" (
  "id" UUID NOT NULL,
  "sourceType" "SupplierImportSource" NOT NULL,
  "sourceFileName" TEXT,
  "sourceMimeType" TEXT,
  "sourceFingerprint" CHAR(64) NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "messageId" TEXT,
  "parserAdapter" TEXT NOT NULL,
  "parserVersion" TEXT NOT NULL,
  "rawContent" TEXT,
  "extraction" JSONB NOT NULL,
  "warnings" JSONB NOT NULL,
  "status" "SupplierImportStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
  "supplierName" TEXT,
  "supplierAccountCode" TEXT,
  "supplierBookingReference" TEXT,
  "ibeReference" TEXT,
  "airlinePnr" TEXT,
  "bookingDate" DATE,
  "reportedAmount" DECIMAL(12,2),
  "reportedCurrency" CHAR(3),
  "amountProvisional" BOOLEAN NOT NULL DEFAULT false,
  "appliedChanges" JSONB,
  "reviewNotes" TEXT,
  "errorCode" TEXT,
  "supplierId" UUID,
  "bookingId" UUID,
  "bookingSupplierId" UUID,
  "importedById" UUID NOT NULL,
  "reviewedById" UUID,
  "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewedAt" TIMESTAMP(3),
  "appliedAt" TIMESTAMP(3),
  CONSTRAINT "SupplierImport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SupplierImportAttachment" (
  "id" UUID NOT NULL,
  "supplierImportId" UUID NOT NULL,
  "kind" "SupplierImportAttachmentKind" NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileType" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "content" BYTEA NOT NULL,
  "bookingDocumentId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierImportAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ETicket" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "bookingSupplierId" UUID,
  "passengerId" UUID,
  "supplierImportId" UUID NOT NULL,
  "documentId" UUID,
  "ticketNumber" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "airlineCode" TEXT,
  "pnr" TEXT,
  "issuedAt" TIMESTAMP(3),
  "status" "ETicketStatus" NOT NULL DEFAULT 'UNKNOWN',
  "passengerName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ETicket_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierImport_dedupeKey_key" ON "SupplierImport"("dedupeKey");
CREATE UNIQUE INDEX "SupplierImport_messageId_key" ON "SupplierImport"("messageId");
CREATE INDEX "SupplierImport_status_importedAt_idx" ON "SupplierImport"("status", "importedAt");
CREATE INDEX "SupplierImport_supplierId_supplierBookingReference_idx" ON "SupplierImport"("supplierId", "supplierBookingReference");
CREATE INDEX "SupplierImport_bookingId_importedAt_idx" ON "SupplierImport"("bookingId", "importedAt");
CREATE INDEX "SupplierImport_airlinePnr_idx" ON "SupplierImport"("airlinePnr");
CREATE INDEX "SupplierImport_ibeReference_idx" ON "SupplierImport"("ibeReference");
CREATE UNIQUE INDEX "SupplierImportAttachment_supplierImportId_fingerprint_key" ON "SupplierImportAttachment"("supplierImportId", "fingerprint");
CREATE INDEX "SupplierImportAttachment_bookingDocumentId_idx" ON "SupplierImportAttachment"("bookingDocumentId");
CREATE UNIQUE INDEX "ETicket_dedupeKey_key" ON "ETicket"("dedupeKey");
CREATE INDEX "ETicket_bookingId_status_idx" ON "ETicket"("bookingId", "status");
CREATE INDEX "ETicket_passengerId_idx" ON "ETicket"("passengerId");
CREATE INDEX "ETicket_bookingSupplierId_idx" ON "ETicket"("bookingSupplierId");
CREATE INDEX "ETicket_supplierImportId_idx" ON "ETicket"("supplierImportId");
CREATE INDEX "ETicket_ticketNumber_idx" ON "ETicket"("ticketNumber");

ALTER TABLE "SupplierImport" ADD CONSTRAINT "SupplierImport_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "Supplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplierImport" ADD CONSTRAINT "SupplierImport_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierImport" ADD CONSTRAINT "SupplierImport_bookingSupplierId_fkey" FOREIGN KEY ("bookingSupplierId") REFERENCES "BookingSupplier"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierImport" ADD CONSTRAINT "SupplierImport_importedById_fkey" FOREIGN KEY ("importedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SupplierImport" ADD CONSTRAINT "SupplierImport_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SupplierImportAttachment" ADD CONSTRAINT "SupplierImportAttachment_supplierImportId_fkey" FOREIGN KEY ("supplierImportId") REFERENCES "SupplierImport"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SupplierImportAttachment" ADD CONSTRAINT "SupplierImportAttachment_bookingDocumentId_fkey" FOREIGN KEY ("bookingDocumentId") REFERENCES "BookingDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ETicket" ADD CONSTRAINT "ETicket_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ETicket" ADD CONSTRAINT "ETicket_bookingSupplierId_fkey" FOREIGN KEY ("bookingSupplierId") REFERENCES "BookingSupplier"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ETicket" ADD CONSTRAINT "ETicket_passengerId_fkey" FOREIGN KEY ("passengerId") REFERENCES "Passenger"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ETicket" ADD CONSTRAINT "ETicket_supplierImportId_fkey" FOREIGN KEY ("supplierImportId") REFERENCES "SupplierImport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ETicket" ADD CONSTRAINT "ETicket_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "BookingDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt") VALUES
  (gen_random_uuid(), 'supplier_import.view', 'View supplier import history and extraction results', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'supplier_import.create', 'Create and preview supplier imports', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'supplier_import.approve', 'Match, approve or reject supplier imports', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER', 'OPERATIONS')
  AND permission."code" IN ('supplier_import.view', 'supplier_import.create', 'supplier_import.approve')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
