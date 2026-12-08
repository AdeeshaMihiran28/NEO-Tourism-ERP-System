ALTER TABLE "HistoricalImportRow"
  ADD COLUMN "reviewNote" TEXT,
  ADD COLUMN "reviewedById" UUID,
  ADD COLUMN "reviewedAt" TIMESTAMP(3);

CREATE INDEX "HistoricalImportRow_reviewedById_idx"
  ON "HistoricalImportRow"("reviewedById");

ALTER TABLE "HistoricalImportRow"
  ADD CONSTRAINT "HistoricalImportRow_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
