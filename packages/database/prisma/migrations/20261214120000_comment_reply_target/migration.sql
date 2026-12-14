BEGIN;
ALTER TABLE "Comment" ADD COLUMN "replyToId" UUID REFERENCES "Comment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
UPDATE "Comment" SET "replyToId" = "assistantForId" WHERE "assistantForId" <> "parentId";
CREATE INDEX "Comment_replyToId_idx" ON "Comment"("replyToId");
COMMIT;
