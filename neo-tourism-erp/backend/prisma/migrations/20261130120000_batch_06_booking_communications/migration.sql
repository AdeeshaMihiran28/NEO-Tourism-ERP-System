-- Batch 06: versioned booking confirmations, communication/approval history,
-- checklist evidence and manual ATOL/compliance readiness records.
-- Additive only. No customer email is sent and no existing record is rewritten.

CREATE TYPE "BookingConfirmationTemplateType" AS ENUM ('FULL_PAYMENT', 'DEPOSIT');
CREATE TYPE "BookingTemplateVersionStatus" AS ENUM ('DRAFT', 'APPROVED', 'RETIRED');
CREATE TYPE "BookingCommunicationDirection" AS ENUM ('OUTBOUND', 'INBOUND');
CREATE TYPE "BookingCommunicationStatus" AS ENUM ('DRAFT', 'QUEUED', 'SENT', 'FAILED', 'RECEIVED', 'UNMATCHED', 'AMBIGUOUS');
CREATE TYPE "BookingCommunicationProvider" AS ENUM ('MOCK', 'MICROSOFT_GRAPH', 'MANUAL');
CREATE TYPE "BookingDeliveryStatus" AS ENUM ('UNKNOWN', 'ACCEPTED', 'DELIVERED', 'FAILED');
CREATE TYPE "CustomerApprovalStatus" AS ENUM ('NOT_REQUESTED', 'AWAITING_CUSTOMER_CONFIRMATION', 'REPLY_RECEIVED', 'REQUIRES_REVIEW', 'CONFIRMED', 'CHANGES_REQUESTED', 'REJECTED');
CREATE TYPE "BookingProtectionApplicability" AS ENUM ('UNKNOWN', 'APPLICABLE', 'NOT_APPLICABLE');
CREATE TYPE "AtolCertificateStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'ISSUED', 'REISSUE_REQUIRED', 'EXPIRED', 'CANCELLED');

CREATE TABLE "BookingEmailTemplate" (
  "id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "type" "BookingConfirmationTemplateType" NOT NULL,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingEmailTemplate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingEmailTemplateVersion" (
  "id" UUID NOT NULL,
  "templateId" UUID NOT NULL,
  "version" INTEGER NOT NULL,
  "subjectTemplate" TEXT NOT NULL,
  "htmlTemplate" TEXT NOT NULL,
  "textTemplate" TEXT NOT NULL,
  "status" "BookingTemplateVersionStatus" NOT NULL DEFAULT 'DRAFT',
  "createdById" UUID NOT NULL,
  "approvedById" UUID,
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingEmailTemplateVersion_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingCommunication" (
  "id" UUID NOT NULL,
  "bookingId" UUID,
  "customerId" UUID,
  "templateVersionId" UUID,
  "direction" "BookingCommunicationDirection" NOT NULL,
  "status" "BookingCommunicationStatus" NOT NULL,
  "provider" "BookingCommunicationProvider" NOT NULL,
  "deliveryStatus" "BookingDeliveryStatus" NOT NULL DEFAULT 'UNKNOWN',
  "isMock" BOOLEAN NOT NULL DEFAULT false,
  "sender" TEXT,
  "recipient" TEXT,
  "subject" TEXT NOT NULL,
  "htmlContent" TEXT,
  "textContent" TEXT NOT NULL,
  "renderWarnings" JSONB NOT NULL,
  "providerMessageId" TEXT,
  "conversationId" TEXT,
  "inReplyTo" TEXT,
  "referenceMessageIds" JSONB,
  "idempotencyKey" TEXT,
  "materialFingerprint" CHAR(64),
  "requiresRenewedApproval" BOOLEAN NOT NULL DEFAULT false,
  "synchronizationStatus" TEXT,
  "errorCode" TEXT,
  "createdById" UUID,
  "sentAt" TIMESTAMP(3),
  "receivedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingCommunication_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingCommunicationAttachment" (
  "id" UUID NOT NULL,
  "communicationId" UUID NOT NULL,
  "documentId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingCommunicationAttachment_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CustomerApproval" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "confirmationCommunicationId" UUID,
  "evidenceCommunicationId" UUID,
  "evidenceDocumentId" UUID,
  "status" "CustomerApprovalStatus" NOT NULL,
  "notes" TEXT,
  "requestedCorrections" TEXT,
  "reviewedById" UUID NOT NULL,
  "reviewedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CustomerApproval_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingChecklistEvidence" (
  "id" UUID NOT NULL,
  "checklistItemId" UUID NOT NULL,
  "documentId" UUID,
  "communicationId" UUID,
  "notes" TEXT,
  "addedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BookingChecklistEvidence_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BookingChecklistEvidence_source_check" CHECK (num_nonnulls("documentId", "communicationId") = 1)
);

CREATE TABLE "BookingProtection" (
  "id" UUID NOT NULL,
  "bookingId" UUID NOT NULL,
  "applicability" "BookingProtectionApplicability" NOT NULL DEFAULT 'UNKNOWN',
  "certificateStatus" "AtolCertificateStatus" NOT NULL DEFAULT 'PENDING',
  "certificateReference" TEXT,
  "certificateIssueDate" DATE,
  "certificateDocumentId" UUID,
  "applicableComponents" JSONB,
  "relatedPaymentIds" JSONB,
  "approvedWording" TEXT,
  "notes" TEXT,
  "updatedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BookingProtection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BookingEmailTemplate_name_key" ON "BookingEmailTemplate"("name");
CREATE INDEX "BookingEmailTemplate_type_isActive_idx" ON "BookingEmailTemplate"("type", "isActive");
CREATE UNIQUE INDEX "BookingEmailTemplateVersion_template_version_key" ON "BookingEmailTemplateVersion"("templateId", "version");
CREATE INDEX "BookingEmailTemplateVersion_template_status_version_idx" ON "BookingEmailTemplateVersion"("templateId", "status", "version");
CREATE UNIQUE INDEX "BookingCommunication_providerMessageId_key" ON "BookingCommunication"("providerMessageId");
CREATE UNIQUE INDEX "BookingCommunication_idempotencyKey_key" ON "BookingCommunication"("idempotencyKey");
CREATE INDEX "BookingCommunication_booking_created_idx" ON "BookingCommunication"("bookingId", "createdAt");
CREATE INDEX "BookingCommunication_customer_created_idx" ON "BookingCommunication"("customerId", "createdAt");
CREATE INDEX "BookingCommunication_conversation_created_idx" ON "BookingCommunication"("conversationId", "createdAt");
CREATE INDEX "BookingCommunication_inReplyTo_idx" ON "BookingCommunication"("inReplyTo");
CREATE INDEX "BookingCommunication_status_created_idx" ON "BookingCommunication"("status", "createdAt");
CREATE UNIQUE INDEX "BookingCommunicationAttachment_comm_document_key" ON "BookingCommunicationAttachment"("communicationId", "documentId");
CREATE INDEX "BookingCommunicationAttachment_document_idx" ON "BookingCommunicationAttachment"("documentId");
CREATE INDEX "CustomerApproval_booking_reviewed_idx" ON "CustomerApproval"("bookingId", "reviewedAt");
CREATE INDEX "CustomerApproval_evidence_idx" ON "CustomerApproval"("evidenceCommunicationId");
CREATE INDEX "CustomerApproval_evidenceDocument_idx" ON "CustomerApproval"("evidenceDocumentId");
CREATE INDEX "BookingChecklistEvidence_item_created_idx" ON "BookingChecklistEvidence"("checklistItemId", "createdAt");
CREATE INDEX "BookingChecklistEvidence_document_idx" ON "BookingChecklistEvidence"("documentId");
CREATE INDEX "BookingChecklistEvidence_communication_idx" ON "BookingChecklistEvidence"("communicationId");
CREATE UNIQUE INDEX "BookingProtection_bookingId_key" ON "BookingProtection"("bookingId");
CREATE INDEX "BookingProtection_applicability_status_idx" ON "BookingProtection"("applicability", "certificateStatus");

ALTER TABLE "BookingEmailTemplate" ADD CONSTRAINT "BookingEmailTemplate_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingEmailTemplateVersion" ADD CONSTRAINT "BookingEmailTemplateVersion_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "BookingEmailTemplate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingEmailTemplateVersion" ADD CONSTRAINT "BookingEmailTemplateVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingEmailTemplateVersion" ADD CONSTRAINT "BookingEmailTemplateVersion_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BookingCommunication" ADD CONSTRAINT "BookingCommunication_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingCommunication" ADD CONSTRAINT "BookingCommunication_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingCommunication" ADD CONSTRAINT "BookingCommunication_templateVersionId_fkey" FOREIGN KEY ("templateVersionId") REFERENCES "BookingEmailTemplateVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingCommunication" ADD CONSTRAINT "BookingCommunication_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BookingCommunicationAttachment" ADD CONSTRAINT "BookingCommunicationAttachment_communicationId_fkey" FOREIGN KEY ("communicationId") REFERENCES "BookingCommunication"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingCommunicationAttachment" ADD CONSTRAINT "BookingCommunicationAttachment_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "BookingDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_confirmationCommunicationId_fkey" FOREIGN KEY ("confirmationCommunicationId") REFERENCES "BookingCommunication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_evidenceCommunicationId_fkey" FOREIGN KEY ("evidenceCommunicationId") REFERENCES "BookingCommunication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_evidenceDocumentId_fkey" FOREIGN KEY ("evidenceDocumentId") REFERENCES "BookingDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CustomerApproval" ADD CONSTRAINT "CustomerApproval_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingChecklistEvidence" ADD CONSTRAINT "BookingChecklistEvidence_checklistItemId_fkey" FOREIGN KEY ("checklistItemId") REFERENCES "BookingChecklistItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BookingChecklistEvidence" ADD CONSTRAINT "BookingChecklistEvidence_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "BookingDocument"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingChecklistEvidence" ADD CONSTRAINT "BookingChecklistEvidence_communicationId_fkey" FOREIGN KEY ("communicationId") REFERENCES "BookingCommunication"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingChecklistEvidence" ADD CONSTRAINT "BookingChecklistEvidence_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingProtection" ADD CONSTRAINT "BookingProtection_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingProtection" ADD CONSTRAINT "BookingProtection_certificateDocumentId_fkey" FOREIGN KEY ("certificateDocumentId") REFERENCES "BookingDocument"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BookingProtection" ADD CONSTRAINT "BookingProtection_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt") VALUES
  (gen_random_uuid(), 'booking_confirmation.view', 'View booking confirmations and communication history', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking_confirmation.generate', 'Generate booking confirmation drafts', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking_confirmation.send', 'Send approved booking confirmations through an authorized provider', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking_template.manage', 'Create booking communication templates and versions', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking_template.approve', 'Approve booking communication template versions', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking_communication.reply_link', 'Link customer email replies to booking communications', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'customer_approval.review', 'Record reviewed customer approval evidence', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking.checklist.evidence', 'Associate evidence with Admin checklist items', CURRENT_TIMESTAMP),
  (gen_random_uuid(), 'booking.protection.manage', 'Record booking protection and certificate readiness', CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role CROSS JOIN "Permission" permission
WHERE (
  role."name" IN ('SUPER_ADMIN', 'MANAGER')
  OR (role."name" = 'OPERATIONS' AND permission."code" NOT IN ('booking_template.manage', 'booking_template.approve'))
  OR (role."name" = 'SALES' AND permission."code" IN (
    'booking_confirmation.view', 'booking_confirmation.generate', 'booking_confirmation.send',
    'booking_communication.reply_link', 'customer_approval.review'
  ))
)
AND permission."code" IN (
  'booking_confirmation.view', 'booking_confirmation.generate', 'booking_confirmation.send',
  'booking_template.manage', 'booking_template.approve', 'booking_communication.reply_link',
  'customer_approval.review', 'booking.checklist.evidence', 'booking.protection.manage'
)
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
