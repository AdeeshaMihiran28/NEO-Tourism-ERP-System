-- Batch 08 is additive. Existing operational rows deliberately remain unassigned
-- until management approves a branch backfill policy.
CREATE TYPE "HistoricalImportFileType" AS ENUM ('CSV', 'XLSX');
CREATE TYPE "HistoricalImportStatus" AS ENUM (
  'UPLOADED',
  'VALIDATED',
  'PENDING_APPROVAL',
  'APPROVED',
  'IMPORTING',
  'COMPLETED',
  'PARTIAL_FAILURE',
  'FAILED',
  'CANCELLED'
);
CREATE TYPE "HistoricalImportRowStatus" AS ENUM (
  'VALID_NEW',
  'EXISTING_MATCH',
  'DUPLICATE_IN_FILE',
  'CONFLICTING_EXISTING',
  'MISSING_REQUIRED',
  'REQUIRES_REVIEW',
  'INVALID',
  'IMPORTED',
  'FAILED'
);

CREATE TABLE "Branch" (
  "id" UUID NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "countryCode" CHAR(2) NOT NULL,
  "timeZone" TEXT NOT NULL,
  "operationalCurrency" CHAR(3) NOT NULL,
  "reportingCurrency" CHAR(3) NOT NULL,
  "contactInformation" JSONB,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Branch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "UserBranch" (
  "id" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "grantedById" UUID NOT NULL,
  "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UserBranch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "EmployeeBranch" (
  "id" UUID NOT NULL,
  "employeeId" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "assignedById" UUID NOT NULL,
  "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeBranch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HistoricalImportBatch" (
  "id" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "sourceFileName" TEXT NOT NULL,
  "sourceMimeType" TEXT NOT NULL,
  "sourceFileSize" INTEGER NOT NULL,
  "sourceHash" TEXT NOT NULL,
  "sourceData" BYTEA NOT NULL,
  "fileType" "HistoricalImportFileType" NOT NULL,
  "worksheetName" TEXT,
  "headerRow" INTEGER NOT NULL DEFAULT 1,
  "mapping" JSONB NOT NULL,
  "mappingVersion" TEXT NOT NULL DEFAULT '1',
  "dateOrder" TEXT,
  "status" "HistoricalImportStatus" NOT NULL DEFAULT 'UPLOADED',
  "dryRun" BOOLEAN NOT NULL DEFAULT true,
  "totalRows" INTEGER NOT NULL DEFAULT 0,
  "validRows" INTEGER NOT NULL DEFAULT 0,
  "invalidRows" INTEGER NOT NULL DEFAULT 0,
  "duplicateRows" INTEGER NOT NULL DEFAULT 0,
  "conflictRows" INTEGER NOT NULL DEFAULT 0,
  "reviewRows" INTEGER NOT NULL DEFAULT 0,
  "importedRows" INTEGER NOT NULL DEFAULT 0,
  "failedRows" INTEGER NOT NULL DEFAULT 0,
  "sourceTotals" JSONB,
  "importTotals" JSONB,
  "createdById" UUID NOT NULL,
  "approvedById" UUID,
  "approvedAt" TIMESTAMP(3),
  "executedAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HistoricalImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HistoricalImportRow" (
  "id" UUID NOT NULL,
  "batchId" UUID NOT NULL,
  "rowNumber" INTEGER NOT NULL,
  "sourceFingerprint" TEXT NOT NULL,
  "status" "HistoricalImportRowStatus" NOT NULL,
  "originalValues" JSONB NOT NULL,
  "normalizedValues" JSONB,
  "validationErrors" JSONB,
  "validationWarnings" JSONB,
  "importedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HistoricalImportRow_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HistoricalBookingRecord" (
  "id" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "customerId" UUID,
  "sourceFingerprint" TEXT NOT NULL,
  "folderNumber" TEXT NOT NULL,
  "folderNumberCanonical" TEXT NOT NULL,
  "customerName" TEXT,
  "customerEmail" TEXT,
  "customerPhone" TEXT,
  "customerReference" TEXT,
  "leadPassengerName" TEXT,
  "additionalPassengers" JSONB,
  "salesAgentName" TEXT,
  "adminAgentName" TEXT,
  "salesAgentId" UUID,
  "adminAgentId" UUID,
  "monthOfSale" TEXT,
  "bookingDate" DATE,
  "monthCompleted" TEXT,
  "travelDate" DATE,
  "returnDate" DATE,
  "destination" TEXT,
  "marketingDestination" TEXT,
  "repeatReferral" TEXT,
  "reservationDetails" TEXT,
  "productsBooked" JSONB,
  "supplierNames" JSONB,
  "bookingReference" TEXT,
  "pnr" TEXT,
  "paymentMethod" TEXT,
  "originalSourceValues" JSONB NOT NULL,
  "importRowId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HistoricalBookingRecord_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "HistoricalFinancialSummary" (
  "id" UUID NOT NULL,
  "historicalBookingId" UUID NOT NULL,
  "branchId" UUID NOT NULL,
  "currency" CHAR(3),
  "chargingAmount" DECIMAL(14,2),
  "recordedRevenue" DECIMAL(14,2),
  "supplierCost" DECIMAL(14,2),
  "adminFee" DECIMAL(14,2),
  "cardProcessingSurcharge" DECIMAL(14,2),
  "passengerCreditNote" DECIMAL(14,2),
  "importedProfit" DECIMAL(14,2),
  "calculatedProfit" DECIMAL(14,2),
  "profitDifference" DECIMAL(14,2),
  "requiresReview" BOOLEAN NOT NULL DEFAULT false,
  "originalSourceValues" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "HistoricalFinancialSummary_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Lead" ADD COLUMN "branchId" UUID;
ALTER TABLE "Booking" ADD COLUMN "branchId" UUID;
ALTER TABLE "FolderNumberScheme" ADD COLUMN "branchId" UUID;

CREATE UNIQUE INDEX "Branch_code_key" ON "Branch"("code");
CREATE INDEX "Branch_isActive_countryCode_idx" ON "Branch"("isActive", "countryCode");
CREATE UNIQUE INDEX "UserBranch_userId_branchId_key" ON "UserBranch"("userId", "branchId");
CREATE INDEX "UserBranch_branchId_userId_idx" ON "UserBranch"("branchId", "userId");
CREATE UNIQUE INDEX "EmployeeBranch_employeeId_branchId_key" ON "EmployeeBranch"("employeeId", "branchId");
CREATE INDEX "EmployeeBranch_branchId_employeeId_idx" ON "EmployeeBranch"("branchId", "employeeId");
CREATE INDEX "HistoricalImportBatch_branchId_status_createdAt_idx" ON "HistoricalImportBatch"("branchId", "status", "createdAt");
CREATE INDEX "HistoricalImportBatch_branchId_sourceHash_idx" ON "HistoricalImportBatch"("branchId", "sourceHash");
CREATE UNIQUE INDEX "HistoricalImportRow_batchId_rowNumber_key" ON "HistoricalImportRow"("batchId", "rowNumber");
CREATE INDEX "HistoricalImportRow_batchId_status_rowNumber_idx" ON "HistoricalImportRow"("batchId", "status", "rowNumber");
CREATE INDEX "HistoricalImportRow_sourceFingerprint_idx" ON "HistoricalImportRow"("sourceFingerprint");
CREATE UNIQUE INDEX "HistoricalBookingRecord_importRowId_key" ON "HistoricalBookingRecord"("importRowId");
CREATE UNIQUE INDEX "HistoricalBookingRecord_branchId_sourceFingerprint_key" ON "HistoricalBookingRecord"("branchId", "sourceFingerprint");
CREATE UNIQUE INDEX "HistoricalBookingRecord_branchId_folderNumberCanonical_key" ON "HistoricalBookingRecord"("branchId", "folderNumberCanonical");
CREATE INDEX "HistoricalBookingRecord_branchId_bookingDate_idx" ON "HistoricalBookingRecord"("branchId", "bookingDate");
CREATE INDEX "HistoricalBookingRecord_customerId_idx" ON "HistoricalBookingRecord"("customerId");
CREATE INDEX "HistoricalBookingRecord_salesAgentId_idx" ON "HistoricalBookingRecord"("salesAgentId");
CREATE INDEX "HistoricalBookingRecord_adminAgentId_idx" ON "HistoricalBookingRecord"("adminAgentId");
CREATE UNIQUE INDEX "HistoricalFinancialSummary_historicalBookingId_key" ON "HistoricalFinancialSummary"("historicalBookingId");
CREATE INDEX "HistoricalFinancialSummary_branchId_requiresReview_idx" ON "HistoricalFinancialSummary"("branchId", "requiresReview");
CREATE INDEX "Lead_branchId_status_assignedUserId_idx" ON "Lead"("branchId", "status", "assignedUserId");
CREATE INDEX "Booking_branchId_createdAt_idx" ON "Booking"("branchId", "createdAt");
CREATE INDEX "FolderNumberScheme_branchId_isActive_idx" ON "FolderNumberScheme"("branchId", "isActive");

ALTER TABLE "Branch" ADD CONSTRAINT "Branch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UserBranch" ADD CONSTRAINT "UserBranch_grantedById_fkey" FOREIGN KEY ("grantedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeBranch" ADD CONSTRAINT "EmployeeBranch_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "Employee"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "EmployeeBranch" ADD CONSTRAINT "EmployeeBranch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EmployeeBranch" ADD CONSTRAINT "EmployeeBranch_assignedById_fkey" FOREIGN KEY ("assignedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportBatch" ADD CONSTRAINT "HistoricalImportBatch_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportBatch" ADD CONSTRAINT "HistoricalImportBatch_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportBatch" ADD CONSTRAINT "HistoricalImportBatch_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalImportRow" ADD CONSTRAINT "HistoricalImportRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "HistoricalImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "HistoricalBookingRecord" ADD CONSTRAINT "HistoricalBookingRecord_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalBookingRecord" ADD CONSTRAINT "HistoricalBookingRecord_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalBookingRecord" ADD CONSTRAINT "HistoricalBookingRecord_salesAgentId_fkey" FOREIGN KEY ("salesAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalBookingRecord" ADD CONSTRAINT "HistoricalBookingRecord_adminAgentId_fkey" FOREIGN KEY ("adminAgentId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "HistoricalBookingRecord" ADD CONSTRAINT "HistoricalBookingRecord_importRowId_fkey" FOREIGN KEY ("importRowId") REFERENCES "HistoricalImportRow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalFinancialSummary" ADD CONSTRAINT "HistoricalFinancialSummary_historicalBookingId_fkey" FOREIGN KEY ("historicalBookingId") REFERENCES "HistoricalBookingRecord"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "HistoricalFinancialSummary" ADD CONSTRAINT "HistoricalFinancialSummary_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FolderNumberScheme" ADD CONSTRAINT "FolderNumberScheme_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;
