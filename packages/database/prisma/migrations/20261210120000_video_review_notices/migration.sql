INSERT INTO "Role" ("id", "key", "name")
VALUES (gen_random_uuid(), 'super_admin', '超级管理员')
ON CONFLICT ("key") DO NOTHING;

UPDATE "User"
SET "roleId" = (SELECT "id" FROM "Role" WHERE "key" = 'super_admin')
WHERE "uid" = 1;

CREATE TABLE "VideoReviewNotice" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "videoId" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "approved" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readAt" TIMESTAMP(3),
    CONSTRAINT "VideoReviewNotice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "VideoReviewNotice_userId_createdAt_id_idx" ON "VideoReviewNotice"("userId", "createdAt", "id");
CREATE INDEX "VideoReviewNotice_userId_readAt_idx" ON "VideoReviewNotice"("userId", "readAt");
CREATE INDEX "VideoReviewNotice_videoId_idx" ON "VideoReviewNotice"("videoId");

ALTER TABLE "VideoReviewNotice" ADD CONSTRAINT "VideoReviewNotice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "VideoReviewNotice" ADD CONSTRAINT "VideoReviewNotice_videoId_fkey" FOREIGN KEY ("videoId") REFERENCES "Video"("id") ON DELETE CASCADE ON UPDATE CASCADE;
