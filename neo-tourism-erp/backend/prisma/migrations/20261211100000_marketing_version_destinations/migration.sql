ALTER TABLE "MarketingContentVersion"
  ADD COLUMN "facebookCaption" TEXT,
  ADD COLUMN "instagramCaption" TEXT,
  ADD COLUMN "selectedChannels" "MarketingChannel"[] NOT NULL DEFAULT ARRAY[]::"MarketingChannel"[];
