-- Scope Booking PNR revisions to an optional flight product so one Booking Folder
-- can retain independent current/history chains for multiple PNRs and suppliers.

ALTER TABLE "PnrImport" ADD COLUMN "bookingSupplierId" UUID;

CREATE INDEX "PnrImport_bookingId_bookingSupplierId_isCurrent_importedAt_idx"
  ON "PnrImport"("bookingId", "bookingSupplierId", "isCurrent", "importedAt");

ALTER TABLE "PnrImport"
  ADD CONSTRAINT "PnrImport_bookingSupplierId_fkey"
  FOREIGN KEY ("bookingSupplierId") REFERENCES "BookingSupplier"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
