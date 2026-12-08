CREATE TYPE "MetaMessageDeliveryStatus" AS ENUM (
  'RECEIVED',
  'PENDING',
  'SENT',
  'DELIVERED',
  'FAILED',
  'UNKNOWN'
);

ALTER TABLE "MetaMessage"
  ADD COLUMN "clientMessageId" UUID,
  ADD COLUMN "sentByUserId" UUID,
  ADD COLUMN "deliveryStatus" "MetaMessageDeliveryStatus" NOT NULL DEFAULT 'RECEIVED',
  ADD COLUMN "acceptedAt" TIMESTAMP(3),
  ADD COLUMN "deliveredAt" TIMESTAMP(3),
  ADD COLUMN "failureCode" TEXT,
  ADD COLUMN "failureMessage" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "MetaMessage"
SET "deliveryStatus" = 'SENT'
WHERE "direction" = 'OUTBOUND';

CREATE UNIQUE INDEX "MetaMessage_clientMessageId_key"
  ON "MetaMessage"("clientMessageId");
CREATE INDEX "MetaMessage_sentByUserId_sentAt_idx"
  ON "MetaMessage"("sentByUserId", "sentAt");

ALTER TABLE "MetaMessage"
  ADD CONSTRAINT "MetaMessage_sentByUserId_fkey"
  FOREIGN KEY ("sentByUserId") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "Permission" ("id", "code", "description", "createdAt")
VALUES (
  gen_random_uuid(),
  'meta.message.reply',
  'Reply to eligible Messenger and Instagram conversations',
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" role
CROSS JOIN "Permission" permission
WHERE role."name" IN ('SALES', 'MANAGER')
  AND permission."code" = 'meta.message.reply'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
