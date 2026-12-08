CREATE TYPE "MetaChannel" AS ENUM ('FACEBOOK', 'MESSENGER', 'INSTAGRAM');
CREATE TYPE "MetaMessageDirection" AS ENUM ('INBOUND', 'OUTBOUND');

CREATE TABLE "MetaLeadImport" (
  "id" UUID NOT NULL,
  "externalLeadId" TEXT NOT NULL,
  "channel" "MetaChannel" NOT NULL,
  "formId" TEXT,
  "adId" TEXT,
  "pageId" TEXT,
  "externalUserId" TEXT,
  "customerId" UUID NOT NULL,
  "leadId" UUID NOT NULL,
  "sourceCreatedAt" TIMESTAMP(3) NOT NULL,
  "lastRetrievedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MetaLeadImport_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MetaIdentity" (
  "id" UUID NOT NULL,
  "channel" "MetaChannel" NOT NULL,
  "externalUserId" TEXT NOT NULL,
  "customerId" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MetaIdentity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MetaConversation" (
  "id" UUID NOT NULL,
  "channel" "MetaChannel" NOT NULL,
  "externalConversationId" TEXT NOT NULL,
  "identityId" UUID,
  "customerId" UUID,
  "leadId" UUID,
  "firstMessageAt" TIMESTAMP(3) NOT NULL,
  "lastMessageAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "MetaConversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MetaMessage" (
  "id" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "externalMessageId" TEXT NOT NULL,
  "senderExternalId" TEXT,
  "direction" "MetaMessageDirection" NOT NULL,
  "text" TEXT,
  "sentAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MetaMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MetaLeadImport_externalLeadId_key" ON "MetaLeadImport"("externalLeadId");
CREATE UNIQUE INDEX "MetaLeadImport_leadId_key" ON "MetaLeadImport"("leadId");
CREATE INDEX "MetaLeadImport_customerId_sourceCreatedAt_idx" ON "MetaLeadImport"("customerId", "sourceCreatedAt");
CREATE INDEX "MetaLeadImport_externalUserId_sourceCreatedAt_idx" ON "MetaLeadImport"("externalUserId", "sourceCreatedAt");
CREATE INDEX "MetaLeadImport_formId_idx" ON "MetaLeadImport"("formId");
CREATE UNIQUE INDEX "MetaIdentity_channel_externalUserId_key" ON "MetaIdentity"("channel", "externalUserId");
CREATE INDEX "MetaIdentity_customerId_idx" ON "MetaIdentity"("customerId");
CREATE UNIQUE INDEX "MetaConversation_channel_externalConversationId_key" ON "MetaConversation"("channel", "externalConversationId");
CREATE INDEX "MetaConversation_identityId_idx" ON "MetaConversation"("identityId");
CREATE INDEX "MetaConversation_customerId_lastMessageAt_idx" ON "MetaConversation"("customerId", "lastMessageAt");
CREATE INDEX "MetaConversation_leadId_lastMessageAt_idx" ON "MetaConversation"("leadId", "lastMessageAt");
CREATE UNIQUE INDEX "MetaMessage_conversationId_externalMessageId_key" ON "MetaMessage"("conversationId", "externalMessageId");
CREATE INDEX "MetaMessage_sentAt_idx" ON "MetaMessage"("sentAt");

ALTER TABLE "MetaLeadImport" ADD CONSTRAINT "MetaLeadImport_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MetaLeadImport" ADD CONSTRAINT "MetaLeadImport_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MetaIdentity" ADD CONSTRAINT "MetaIdentity_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MetaConversation" ADD CONSTRAINT "MetaConversation_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "MetaIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MetaConversation" ADD CONSTRAINT "MetaConversation_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MetaConversation" ADD CONSTRAINT "MetaConversation_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "MetaMessage" ADD CONSTRAINT "MetaMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "MetaConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
