ALTER TABLE "User" ADD COLUMN "bio" VARCHAR(160) NOT NULL DEFAULT '';

CREATE TABLE "UserAvatar" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "image" BYTEA NOT NULL,
    CONSTRAINT "UserAvatar_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "UserAvatar_userId_key" ON "UserAvatar"("userId");

ALTER TABLE "UserAvatar" ADD CONSTRAINT "UserAvatar_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
