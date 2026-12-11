CREATE TABLE "FavoriteFolder" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "name" VARCHAR(40) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FavoriteFolder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FavoriteFolder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "FavoriteFolderItem" (
    "folderId" UUID NOT NULL,
    "videoKey" VARCHAR(80) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FavoriteFolderItem_pkey" PRIMARY KEY ("folderId", "videoKey"),
    CONSTRAINT "FavoriteFolderItem_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "FavoriteFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "FavoriteFolder_userId_name_key" ON "FavoriteFolder"("userId", "name");
CREATE INDEX "FavoriteFolder_userId_createdAt_idx" ON "FavoriteFolder"("userId", "createdAt");
CREATE INDEX "FavoriteFolderItem_folderId_createdAt_idx" ON "FavoriteFolderItem"("folderId", "createdAt");

INSERT INTO "FavoriteFolder" ("id", "userId", "name")
SELECT gen_random_uuid(), "userId", '默认收藏夹'
FROM (SELECT DISTINCT "userId" FROM "Favorite") AS users_with_favorites;

INSERT INTO "FavoriteFolderItem" ("folderId", "videoKey", "createdAt")
SELECT folder."id", favorite."videoId"::text, favorite."createdAt"
FROM "Favorite" AS favorite
JOIN "FavoriteFolder" AS folder ON folder."userId" = favorite."userId" AND folder."name" = '默认收藏夹';
