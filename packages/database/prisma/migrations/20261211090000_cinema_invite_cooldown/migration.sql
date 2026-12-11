DROP INDEX "DirectMessage_senderId_recipientId_cinemaPath_key";
CREATE INDEX "DirectMessage_senderId_recipientId_cinemaPath_createdAt_idx"
    ON "DirectMessage"("senderId", "recipientId", "cinemaPath", "createdAt" DESC);
