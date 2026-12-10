ALTER TABLE "DirectMessage" ADD COLUMN "readAt" TIMESTAMP(3);

CREATE INDEX "DirectMessage_recipientId_readAt_senderId_idx" ON "DirectMessage"("recipientId", "readAt", "senderId");
