-- Batch 05 corrective: preserve links back to the original Sales product/passenger.
-- Additive only. Existing supplier imports, e-tickets and Sales records are unchanged.

ALTER TABLE "SupplierImport"
  ADD COLUMN "saleSubmissionProductId" UUID;

ALTER TABLE "ETicket"
  ADD COLUMN "saleSubmissionProductId" UUID,
  ADD COLUMN "saleSubmissionPassengerId" UUID;

CREATE INDEX "SupplierImport_saleSubmissionProductId_idx"
  ON "SupplierImport"("saleSubmissionProductId");
CREATE INDEX "ETicket_saleSubmissionProductId_idx"
  ON "ETicket"("saleSubmissionProductId");
CREATE INDEX "ETicket_saleSubmissionPassengerId_idx"
  ON "ETicket"("saleSubmissionPassengerId");

ALTER TABLE "SupplierImport"
  ADD CONSTRAINT "SupplierImport_saleSubmissionProductId_fkey"
  FOREIGN KEY ("saleSubmissionProductId") REFERENCES "SaleSubmissionProduct"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ETicket"
  ADD CONSTRAINT "ETicket_saleSubmissionProductId_fkey"
  FOREIGN KEY ("saleSubmissionProductId") REFERENCES "SaleSubmissionProduct"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ETicket"
  ADD CONSTRAINT "ETicket_saleSubmissionPassengerId_fkey"
  FOREIGN KEY ("saleSubmissionPassengerId") REFERENCES "SaleSubmissionPassenger"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
