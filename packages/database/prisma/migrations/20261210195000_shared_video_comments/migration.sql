BEGIN;

ALTER TABLE "Comment" ADD COLUMN "threadKey" VARCHAR(80);
UPDATE "Comment" SET "threadKey" = "videoId"::text;

ALTER TABLE "Comment"
    ALTER COLUMN "threadKey" SET NOT NULL,
    ALTER COLUMN "videoId" DROP NOT NULL,
    DROP CONSTRAINT "Comment_parentId_videoId_fkey",
    ADD CONSTRAINT "Comment_thread_target_check" CHECK (
        ("videoId" IS NOT NULL AND "threadKey" = "videoId"::text)
        OR ("videoId" IS NULL AND "threadKey" ~ '^[a-z]+(-[a-z]+)*$')
    );

DROP INDEX "Comment_id_videoId_key";
DROP INDEX "Comment_videoId_parentId_createdAt_id_idx";
DROP INDEX "Comment_parentId_videoId_idx";

CREATE UNIQUE INDEX "Comment_id_threadKey_key" ON "Comment"("id", "threadKey");
CREATE INDEX "Comment_threadKey_parentId_createdAt_id_idx" ON "Comment"("threadKey", "parentId", "createdAt", "id");
CREATE INDEX "Comment_parentId_threadKey_idx" ON "Comment"("parentId", "threadKey");
CREATE INDEX "Comment_videoId_idx" ON "Comment"("videoId");

ALTER TABLE "Comment" ADD CONSTRAINT "Comment_parentId_threadKey_fkey"
    FOREIGN KEY ("parentId", "threadKey") REFERENCES "Comment"("id", "threadKey") ON DELETE NO ACTION ON UPDATE CASCADE;

COMMIT;
