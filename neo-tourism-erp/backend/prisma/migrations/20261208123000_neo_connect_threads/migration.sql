ALTER TABLE "NeoDirectMessage" ADD COLUMN "parentMessageId" UUID;
CREATE INDEX "NeoDirectMessage_parentMessageId_createdAt_id_idx" ON "NeoDirectMessage"("parentMessageId", "createdAt", "id");
ALTER TABLE "NeoDirectMessage" ADD CONSTRAINT "NeoDirectMessage_parentMessageId_fkey" FOREIGN KEY ("parentMessageId") REFERENCES "NeoDirectMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
