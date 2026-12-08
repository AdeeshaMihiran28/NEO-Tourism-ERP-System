-- Batch 03: Admin operations, folder numbering and Admin PC Reply.
-- Additive migration. Existing folder numbers, Sales Payment Cards and booking
-- records are preserved; no historical folder is merged, deleted or renumbered.

CREATE TYPE "BookingFolderSource" AS ENUM ('SALE_SUBMISSION', 'MANUAL', 'HISTORICAL');
CREATE TYPE "FolderNumberSource" AS ENUM ('AUTO', 'MANUAL', 'HISTORICAL');
CREATE TYPE "AdminPcReplyStatus" AS ENUM ('DRAFT', 'FINALIZED', 'SUPERSEDED');
CREATE TYPE "BookingTaskPriority" AS ENUM ('LOW', 'NORMAL', 'HIGH', 'URGENT');

ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'SALE_CLAIMED_BY_ADMIN';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'SALE_REASSIGNED_BY_ADMIN';
ALTER TYPE "LeadActivityType" ADD VALUE IF NOT EXISTS 'ADMIN_PC_REPLY_FINALIZED';

ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SALE_CLAIMED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'SALE_REASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ADMIN_PC_REPLY_FINALIZED';

CREATE TABLE "FolderNumberScheme" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "prefix" TEXT,
  "padding" INTEGER NOT NULL DEFAULT 6,
  "startNumber" INTEGER NOT NULL,
  "nextNumber" INTEGER NOT NULL,
  "maxNumber" INTEGER,
  "isActive" BOOLEAN NOT NULL DEFAULT false,
  "notes" TEXT,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FolderNumberScheme_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FolderNumberScheme_name_key" ON "FolderNumberScheme"("name");
CREATE INDEX "FolderNumberScheme_isActive_idx" ON "FolderNumberScheme"("isActive");

CREATE TABLE "FolderNumberAllocation" (
  "id" UUID NOT NULL,
  "schemeId" UUID NOT NULL,
  "bookingId" UUID,
  "number" TEXT NOT NULL,
  "canonical" TEXT NOT NULL,
  "source" "FolderNumberSource" NOT NULL DEFAULT 'AUTO',
  "allocatedById" UUID NOT NULL,
  "allocatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "notes" TEXT,
  CONSTRAINT "FolderNumberAllocation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FolderNumberAllocation_bookingId_key" ON "FolderNumberAllocation"("bookingId");
CREATE UNIQUE INDEX "FolderNumberAllocation_schemeId_canonical_key" ON "FolderNumberAllocation"("schemeId", "canonical");
CREATE INDEX "FolderNumberAllocation_schemeId_number_idx" ON "FolderNumberAllocation"("schemeId", "number");
CREATE INDEX "FolderNumberAllocation_allocatedById_allocatedAt_idx" ON "FolderNumberAllocation"("allocatedById", "allocatedAt");

CREATE TABLE "AdminPcReply" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "status" "AdminPcReplyStatus" NOT NULL DEFAULT 'DRAFT',
  "snapshot" JSONB NOT NULL,
  "preparedById" UUID NOT NULL,
  "finalizedById" UUID,
  "finalizedAt" TIMESTAMP(3),
  "supersededAt" TIMESTAMP(3),
  "notes" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AdminPcReply_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AdminPcReply_bookingId_version_key" ON "AdminPcReply"("bookingId", "version");
CREATE INDEX "AdminPcReply_bookingId_status_version_idx" ON "AdminPcReply"("bookingId", "status", "version");
CREATE INDEX "AdminPcReply_finalizedById_idx" ON "AdminPcReply"("finalizedById");

ALTER TABLE "SaleSubmission"
  ADD COLUMN "adminOwnerId" UUID,
  ADD COLUMN "adminClaimedAt" TIMESTAMP(3),
  ADD COLUMN "adminAcceptedAt" TIMESTAMP(3);

CREATE INDEX "SaleSubmission_adminOwnerId_status_idx" ON "SaleSubmission"("adminOwnerId", "status");

ALTER TABLE "Booking"
  ALTER COLUMN "leadId" DROP NOT NULL,
  ALTER COLUMN "saleSubmissionId" DROP NOT NULL,
  ADD COLUMN "folderSource" "BookingFolderSource" NOT NULL DEFAULT 'SALE_SUBMISSION',
  ADD COLUMN "folderNumberCanonical" TEXT,
  ADD COLUMN "folderSchemeId" UUID,
  ADD COLUMN "folderSequence" INTEGER,
  ADD COLUMN "manualReason" TEXT;

CREATE UNIQUE INDEX "Booking_folderNumberCanonical_key" ON "Booking"("folderNumberCanonical");
CREATE INDEX "Booking_folderSchemeId_folderSequence_idx" ON "Booking"("folderSchemeId", "folderSequence");

ALTER TABLE "BookingSupplier" ADD COLUMN "freeCancellationDate" DATE;
ALTER TABLE "BookingChecklistItem" ADD COLUMN "isRequired" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "BookingTask" ADD COLUMN "priority" "BookingTaskPriority" NOT NULL DEFAULT 'NORMAL';

CREATE INDEX "BookingTask_priority_status_dueAt_idx" ON "BookingTask"("priority", "status", "dueAt");

ALTER TABLE "FolderNumberScheme"
  ADD CONSTRAINT "FolderNumberScheme_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FolderNumberAllocation"
  ADD CONSTRAINT "FolderNumberAllocation_schemeId_fkey"
  FOREIGN KEY ("schemeId") REFERENCES "FolderNumberScheme"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "FolderNumberAllocation_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "FolderNumberAllocation_allocatedById_fkey"
  FOREIGN KEY ("allocatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "AdminPcReply"
  ADD CONSTRAINT "AdminPcReply_bookingId_fkey"
  FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "AdminPcReply_preparedById_fkey"
  FOREIGN KEY ("preparedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "AdminPcReply_finalizedById_fkey"
  FOREIGN KEY ("finalizedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "SaleSubmission"
  ADD CONSTRAINT "SaleSubmission_adminOwnerId_fkey"
  FOREIGN KEY ("adminOwnerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Booking"
  ADD CONSTRAINT "Booking_folderSchemeId_fkey"
  FOREIGN KEY ("folderSchemeId") REFERENCES "FolderNumberScheme"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES
  (gen_random_uuid(), 'admin.sale.claim', 'Claim submitted Payment Cards for Admin processing', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'admin.sale.reassign', 'Reassign Admin processing ownership with audit history', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking.create_manual', 'Create an approved manual booking folder', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking.folder.allocate', 'Allocate and manage booking folder numbers', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking.folder.settings.manage', 'Configure folder numbering schemes', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'admin.pc_reply.view', 'View Admin PC Replies for a booking folder', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'admin.pc_reply.edit', 'Prepare and revise Admin PC Reply drafts', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'admin.pc_reply.finalize', 'Finalize and submit Admin PC Replies to Sales', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'OPERATIONS', 'MANAGER')
  AND permission."code" IN (
    'admin.sale.claim',
    'admin.sale.reassign',
    'booking.create_manual',
    'booking.folder.allocate',
    'admin.pc_reply.view',
    'admin.pc_reply.edit',
    'admin.pc_reply.finalize'
  )
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" IN ('SUPER_ADMIN', 'MANAGER')
  AND permission."code" = 'booking.folder.settings.manage'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- Sales agents receive the finalized Admin PC Reply and authorized ticket
-- documents through the existing booking.view permission; they cannot allocate
-- Admin folder numbers or edit Admin PC Replies.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" = 'SALES'
  AND permission."code" = 'admin.pc_reply.view'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
