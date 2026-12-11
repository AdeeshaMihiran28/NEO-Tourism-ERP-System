CREATE TABLE "MarketingAsset" (
  "id" UUID NOT NULL,
  "scopeKey" TEXT NOT NULL,
  "sha256" CHAR(64) NOT NULL,
  "fileName" TEXT NOT NULL,
  "mimeType" TEXT NOT NULL,
  "fileSize" INTEGER NOT NULL,
  "content" BYTEA NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "description" TEXT,
  "category" TEXT,
  "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "archivedAt" TIMESTAMP(3),
  "uploadedById" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "MarketingAsset_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarketingAsset_scopeKey_sha256_key" ON "MarketingAsset"("scopeKey", "sha256");
CREATE INDEX "MarketingAsset_scopeKey_createdAt_idx" ON "MarketingAsset"("scopeKey", "createdAt");
ALTER TABLE "MarketingAsset" ADD CONSTRAINT "MarketingAsset_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MarketingContentVersion" ADD COLUMN "assetId" UUID;
CREATE INDEX "MarketingContentVersion_assetId_idx" ON "MarketingContentVersion"("assetId");
ALTER TABLE "MarketingContentVersion" ADD CONSTRAINT "MarketingContentVersion_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MarketingAsset"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
