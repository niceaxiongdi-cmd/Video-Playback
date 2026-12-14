-- CreateTable
CREATE TABLE "CommentReaction" (
    "userId" UUID NOT NULL,
    "commentId" UUID NOT NULL,
    "value" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommentReaction_pkey" PRIMARY KEY ("userId","commentId")
);

-- CreateTable
CREATE TABLE "VideoStat" (
    "videoKey" VARCHAR(80) NOT NULL,
    "shareCount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "VideoStat_pkey" PRIMARY KEY ("videoKey")
);

-- CreateIndex
CREATE INDEX "CommentReaction_commentId_value_idx" ON "CommentReaction"("commentId", "value");

-- AddForeignKey
ALTER TABLE "CommentReaction" ADD CONSTRAINT "CommentReaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentReaction" ADD CONSTRAINT "CommentReaction_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
