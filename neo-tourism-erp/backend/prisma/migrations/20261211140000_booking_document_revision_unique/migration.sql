-- Root documents have NULL revisionRootId and remain distinct. A duplicate
-- non-null root/revision pair must block this migration for manual review.
CREATE UNIQUE INDEX "BookingDocument_revisionRootId_revisionNumber_key"
ON "BookingDocument"("revisionRootId", "revisionNumber");
