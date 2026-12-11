CREATE TABLE "NeoDirectReaction" (
  "id" UUID NOT NULL,
  "messageId" UUID NOT NULL,
  "userId" UUID NOT NULL,
  "emoji" VARCHAR(16) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NeoDirectReaction_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "NeoDirectReaction_messageId_userId_emoji_key" ON "NeoDirectReaction"("messageId", "userId", "emoji");
CREATE INDEX "NeoDirectReaction_messageId_emoji_idx" ON "NeoDirectReaction"("messageId", "emoji");
ALTER TABLE "NeoDirectReaction" ADD CONSTRAINT "NeoDirectReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "NeoDirectMessage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoDirectReaction" ADD CONSTRAINT "NeoDirectReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
