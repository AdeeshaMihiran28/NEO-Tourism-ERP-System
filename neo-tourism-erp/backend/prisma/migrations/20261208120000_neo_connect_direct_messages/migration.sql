CREATE TABLE "NeoDirectConversation" (
    "id" UUID NOT NULL,
    "firstUserId" UUID NOT NULL,
    "secondUserId" UUID NOT NULL,
    "firstReadAt" TIMESTAMP(3),
    "secondReadAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "NeoDirectConversation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "NeoDirectConversation_ordered_users_check" CHECK ("firstUserId" < "secondUserId")
);

CREATE TABLE "NeoDirectMessage" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "senderId" UUID NOT NULL,
    "clientMessageId" UUID NOT NULL,
    "text" VARCHAR(5000) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "NeoDirectMessage_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NeoDirectConversation_firstUserId_secondUserId_key" ON "NeoDirectConversation"("firstUserId", "secondUserId");
CREATE INDEX "NeoDirectConversation_secondUserId_updatedAt_idx" ON "NeoDirectConversation"("secondUserId", "updatedAt");
CREATE UNIQUE INDEX "NeoDirectMessage_clientMessageId_key" ON "NeoDirectMessage"("clientMessageId");
CREATE INDEX "NeoDirectMessage_conversationId_createdAt_id_idx" ON "NeoDirectMessage"("conversationId", "createdAt", "id");

ALTER TABLE "NeoDirectConversation" ADD CONSTRAINT "NeoDirectConversation_firstUserId_fkey" FOREIGN KEY ("firstUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoDirectConversation" ADD CONSTRAINT "NeoDirectConversation_secondUserId_fkey" FOREIGN KEY ("secondUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoDirectMessage" ADD CONSTRAINT "NeoDirectMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "NeoDirectConversation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "NeoDirectMessage" ADD CONSTRAINT "NeoDirectMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
