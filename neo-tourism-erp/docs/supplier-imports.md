# Supplier confirmation imports

## Scope

Batch 05 adds an authorized Admin/Operations review workflow at
`/operations/supplier-imports`. It reuses Booking Folders, suppliers,
passengers, Booking documents, PNR imports, audit logging and draft Admin PC
Replies. It does not create Booking Folders, suppliers, payments or verified
supplier costs.

## Supported inputs

| Input | Status | Behaviour |
| --- | --- | --- |
| Pasted plain text or HTML-derived text | Supported and synthetic-tested | Normalized and parsed through the supplier adapter. |
| EML (`message/rfc822`) | Supported and synthetic-tested | Headers, text/HTML parts and safe attachments are decoded; scripts/styles are removed and remote content is never fetched. |
| PDF/PNG/JPEG/WebP attachments | Storage and manual review only | Private bytes are retained and can be copied into Booking documents after review. No text/OCR extraction is claimed. |
| MSG | Not supported | Rejected explicitly; convert to EML outside the ERP. No compatible parser is installed. |
| External links, macros, scripts and archives | Not supported | Never fetched or executed. |

Uploads are limited to six files and 10 MB per file. The first implementation
uses a versioned `BrightsunParser`; unknown/unrecognized content remains a
reviewable import with warnings rather than guessed data.

## Extracted and reviewed data

The Brightsun adapter extracts only values explicitly present in the source:
supplier/account identifiers, supplier/IBE/airline references, booking date,
reported amount/currency/provisional state, passenger names/types, ticket
numbers/status, booking/ticket status, conditions/remarks and the supported
Batch 04 itinerary fields. Missing terminals, baggage or other values remain
empty.

Candidate Booking Folders are scored using exact supplier/IBE/PNR references,
existing supplier relations, exact passenger names and itinerary route
comparison. Reference matches have the highest weight. Candidates, match
reasons and conflicts are displayed, but an authorized reviewer must select a
folder and each field to apply. No folder is created automatically.

Approved itinerary data goes through the existing PNR service and its revision,
passenger matching, timezone and audit controls. Ticket creation requires an
explicit Booking passenger mapping. Source fingerprints, Message-ID, attachment
fingerprints and ticket dedupe keys prevent repeat records; a
transaction-scoped PostgreSQL advisory lock makes simultaneous delivery of the
same source idempotent. New/revised supplier confirmations remain separate
history.

## Finance and Admin Reply safeguards

- Supplier-reported amounts are stored as provisional estimated supplier cost.
- Existing `supplierCost`, `SupplierInvoice`, `SupplierPayment`, payment fees and
  Sales Payment Card financial snapshots are not changed.
- An email amount never creates a Payment-out transaction.
- Approved information refreshes only the latest **Draft** Admin PC Reply.
  Finalized replies remain immutable.
- The draft displays the reported supplier amount separately from the verified
  cost used by current financial projections.

## Security and audit

Endpoints require JWT plus `supplier_import.view`,
`supplier_import.create` or `supplier_import.approve`. Seeded Super Admin,
Manager and Operations roles receive these permissions. Source files and
attachments remain private database bytes and downloads use authorized,
no-store endpoints. Raw content, ticket values and message bodies are excluded
from audit payloads/logging. Imported HTML is normalized as text and embedded
active content is not rendered.

Primary endpoints:

- `GET /supplier-imports` and `GET /supplier-imports/:id`
- `POST /supplier-imports/text` and `POST /supplier-imports/files`
- `POST /supplier-imports/:id/match`
- `POST /supplier-imports/:id/approve`
- `POST /supplier-imports/:id/reject`
- `GET /supplier-imports/:id/attachments/:attachmentId`

## Database and deployment

Additive migrations:

- `20261130100000_batch_05_supplier_imports`
- `20261130103000_batch_05_supplier_import_sales_links`

They add import, attachment and e-ticket history plus enums, indexes, unique
constraints, relationships and permissions. They were applied only to the
disposable local database `neo_tourism_erp_meta_batch02_test_20261121a`. Review
them against a production backup before any shared/production deployment.

## Manual UAT

1. Sign in as an Operations/Manager user and open **Admin & Operations →
   Supplier Imports**.
2. Paste a synthetic Brightsun confirmation or upload a synthetic EML with a
   PDF attachment.
3. Confirm extracted values/warnings and choose the intended existing Booking
   Folder/product.
4. Select only the approved fields; map every selected ticket to a Booking
   passenger; then approve.
5. Confirm references/itinerary/tickets/documents appear once, provisional cost
   is separate, no supplier payment was created and the Draft Admin Reply was
   refreshed.
6. Re-import the same EML and confirm the existing import opens without duplicate
   records. Test rejection and an unauthorized account.

## Known limitations and blockers

- Only synthetic Brightsun examples are verified. Real sanitized Brightsun EML
  and confirmation variants are required before production compatibility can be
  claimed.
- PDF text extraction, scanned-PDF OCR, encrypted-PDF detection and image OCR
  are not implemented in this workflow; files are preserved for manual review.
- MSG parsing, live Outlook/Microsoft Graph ingestion, malware scanning,
  quarantine/retention automation and durable external object storage remain
  unavailable.
- Advanced refund/cancellation/profit/reconciliation rules remain deferred.
- Interactive browser role-matrix UAT and production/shared migration are still
  required before release.
