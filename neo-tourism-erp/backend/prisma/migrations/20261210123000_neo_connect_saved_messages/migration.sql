CREATE TABLE "NeoSavedDirectMessage" (
  "id" UUID NOT NULL,
  "messageId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NeoSavedDirectMessage_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NeoSavedDirectMessage_messageId_userId_key" ON "NeoSavedDirectMessage"("messageId", "userId");
CREATE INDEX "NeoSavedDirectMessage_userId_createdAt_idx" ON "NeoSavedDirectMessage"("userId", "createdAt");
ALTER TABLE "NeoSavedDirectMessage" ADD CONSTRAINT "NeoSavedDirectMessage_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "NeoDirectMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoSavedDirectMessage" ADD CONSTRAINT "NeoSavedDirectMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
