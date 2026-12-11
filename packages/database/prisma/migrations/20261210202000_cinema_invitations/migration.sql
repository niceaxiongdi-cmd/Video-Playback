ALTER TABLE "DirectMessage" ADD COLUMN "cinemaPath" VARCHAR(120);
CREATE UNIQUE INDEX "DirectMessage_senderId_recipientId_cinemaPath_key"
    ON "DirectMessage"("senderId", "recipientId", "cinemaPath");
