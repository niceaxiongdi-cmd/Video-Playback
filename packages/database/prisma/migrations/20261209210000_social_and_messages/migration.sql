ALTER TABLE "User"
  ADD COLUMN "uid" SERIAL NOT NULL,
  ADD COLUMN "showFollowing" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "showFollowers" BOOLEAN NOT NULL DEFAULT true;
CREATE UNIQUE INDEX "User_uid_key" ON "User"("uid");

CREATE TABLE "Follow" (
  "followerId" UUID NOT NULL,
  "targetId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Follow_pkey" PRIMARY KEY ("followerId", "targetId"),
  CONSTRAINT "Follow_followerId_fkey" FOREIGN KEY ("followerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "Follow_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "Follow_targetId_createdAt_followerId_idx" ON "Follow"("targetId", "createdAt", "followerId");
CREATE INDEX "Follow_followerId_createdAt_targetId_idx" ON "Follow"("followerId", "createdAt", "targetId");

CREATE TABLE "DirectMessage" (
  "id" UUID NOT NULL,
  "senderId" UUID NOT NULL,
  "recipientId" UUID NOT NULL,
  "body" VARCHAR(2000) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DirectMessage_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "DirectMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "DirectMessage_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "DirectMessage_senderId_createdAt_id_idx" ON "DirectMessage"("senderId", "createdAt", "id");
CREATE INDEX "DirectMessage_recipientId_createdAt_id_idx" ON "DirectMessage"("recipientId", "createdAt", "id");
CREATE INDEX "DirectMessage_senderId_recipientId_createdAt_id_idx" ON "DirectMessage"("senderId", "recipientId", "createdAt", "id");
