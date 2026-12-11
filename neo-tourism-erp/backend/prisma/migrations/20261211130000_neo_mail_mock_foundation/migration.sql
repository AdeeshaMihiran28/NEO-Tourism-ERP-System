CREATE TYPE "NeoMailFolder" AS ENUM ('INBOX', 'SENT', 'DRAFT', 'ARCHIVE', 'DELETED');
CREATE TYPE "NeoMailMessageState" AS ENUM ('RECEIVED', 'DRAFT', 'MOCK_PENDING', 'MOCK_ACCEPTED', 'MOCK_FAILED');

CREATE TABLE "NeoMailAccount" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'MOCK',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NeoMailAccount_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "NeoMailMessage" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "folder" "NeoMailFolder" NOT NULL,
    "state" "NeoMailMessageState" NOT NULL,
    "providerMessageId" TEXT,
    "clientMessageId" UUID,
    "threadId" UUID NOT NULL,
    "inReplyToId" UUID,
    "fromAddress" TEXT NOT NULL,
    "toAddress" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "bodyText" TEXT NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    CONSTRAINT "NeoMailMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NeoMailAccount_userId_key" ON "NeoMailAccount"("userId");
CREATE UNIQUE INDEX "NeoMailAccount_address_key" ON "NeoMailAccount"("address");
CREATE UNIQUE INDEX "NeoMailMessage_accountId_providerMessageId_key" ON "NeoMailMessage"("accountId", "providerMessageId");
CREATE UNIQUE INDEX "NeoMailMessage_accountId_clientMessageId_key" ON "NeoMailMessage"("accountId", "clientMessageId");
CREATE INDEX "NeoMailMessage_accountId_folder_createdAt_idx" ON "NeoMailMessage"("accountId", "folder", "createdAt");
CREATE INDEX "NeoMailMessage_accountId_threadId_createdAt_idx" ON "NeoMailMessage"("accountId", "threadId", "createdAt");

ALTER TABLE "NeoMailAccount" ADD CONSTRAINT "NeoMailAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoMailMessage" ADD CONSTRAINT "NeoMailMessage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "NeoMailAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
