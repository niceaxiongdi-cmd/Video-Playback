BEGIN;
ALTER TABLE "Comment"
  ALTER COLUMN "authorId" DROP NOT NULL,
  ADD COLUMN "assistantForId" UUID,
  ADD COLUMN "assistantStatus" VARCHAR(10),
  ADD CONSTRAINT "Comment_assistant_author_check" CHECK (
    ("authorId" IS NOT NULL AND "assistantForId" IS NULL) OR
    ("authorId" IS NULL AND "assistantForId" IS NOT NULL AND "parentId" IS NOT NULL AND "assistantStatus" IS NULL)
  ),
  ADD CONSTRAINT "Comment_assistant_status_check" CHECK ("assistantStatus" IN ('pending','answered','failed')),
  ADD CONSTRAINT "Comment_assistantForId_fkey" FOREIGN KEY ("assistantForId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Comment_assistantForId_key" ON "Comment"("assistantForId");
COMMIT;
