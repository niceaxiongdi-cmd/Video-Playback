ALTER TABLE "Video"
    ADD COLUMN "seriesName" VARCHAR(120),
    ADD COLUMN "episodeNumber" INTEGER,
    ADD CONSTRAINT "Video_episode_metadata_check" CHECK (
        ("seriesName" IS NULL AND "episodeNumber" IS NULL)
        OR ("seriesName" IS NOT NULL AND "episodeNumber" IS NOT NULL AND "episodeNumber" BETWEEN 1 AND 9999)
    );

CREATE UNIQUE INDEX "Video_active_series_episode_key" ON "Video"("uploaderId", "seriesName", "episodeNumber")
    WHERE "deletedAt" IS NULL AND "seriesName" IS NOT NULL;
