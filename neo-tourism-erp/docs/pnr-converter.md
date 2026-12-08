# PNR converter

## Scope

Batch 04 adds a reviewed, manual Amadeus cryptic-text workflow. It does not call Amadeus or another GDS. Parser version `amadeus-cryptic-1.0.0` recognizes the documented synthetic line patterns and keeps unrecognized or ambiguous values visible for manual review. It must not be described as a universal GDS parser.

The converter is embedded in editable Sales flight products and authorized Booking Workspaces. It reuses Customer passengers, immutable submitted Sales Payment Cards, Booking folders/products, references, product issues, audit logging and existing ownership/RBAC rules.

## Supported extraction

- record locator/PNR;
- adults, children, infants, titles and multi-passenger name lines;
- marketing and operating carrier, flight number, reservation/cabin class;
- origin/destination, local dates/times, terminals, status and seat count;
- aircraft, explicit baggage, meal and SSR text when present;
- one-way, connecting, return and multi-city journey suggestions;
- UTC instants, segment durations, layovers and overnight day offsets.

Users can review/edit extracted passenger and segment fields before applying. Exact normalized names may link to an existing passenger. Missing, duplicate or similar names are flagged; similar names are never automatically merged. PNR data never overwrites verified passport data.

## Time zones and reference data

The checked-in airport catalog is a deliberately small reviewed subset of the public-domain OurAirports data. Airport IANA zone identifiers are evaluated by the host JavaScript `Intl` implementation, whose time-zone rules come from the runtime's IANA time-zone database. Unknown airport/airline codes remain unresolved and block apply when a safe UTC duration cannot be calculated.

The current airline catalog is a small common-carrier name map. No airline logos or paid reference services are included. Extending either catalog requires source/license review and tests.

Dates without a year require an explicit review year. Durations use UTC instants, not local-clock subtraction. DST, international date-line and invalid/non-positive duration cases are covered by focused tests.

## Persistence and safety

- `PnrImport` stores immutable raw text, a normalized SHA-256 fingerprint, parser version, extraction/warnings, actor/time and revision links.
- `FlightSegment` stores reviewed structured operational data per import.
- `PnrImportPassenger` stores extracted identity plus reviewed matching outcome.
- Identical raw text is idempotent per target. A PNR is not globally unique.
- A revised import supersedes, but never deletes, the prior version.
- Sales apply is owner-only and limited to a `DRAFT` Payment Card. It updates itinerary fields and passenger associations but not price/cost/payment state.
- Booking apply preserves the original Sales product and records a product issue for reviewed revisions when a Booking product is selected.
- A segment reservation status (including cancellation text such as `XX`) does not automatically change Booking, ticket, payment, product or travel status.
- Raw text is returned only by an authorized target-specific detail route. List routes omit it, audit values exclude it, input is length-limited, and rendered text is handled as React text rather than executable markup.

## API routes

- `POST /sale-submissions/:saleId/products/:productId/pnr/preview`
- `POST /sale-submissions/:saleId/products/:productId/pnr/apply`
- `GET /sale-submissions/:saleId/products/:productId/pnr/imports`
- `GET /sale-submissions/:saleId/products/:productId/pnr/imports/:importId`
- `POST /bookings/:bookingId/pnr/preview`
- `POST /bookings/:bookingId/pnr/apply`
- `GET /bookings/:bookingId/pnr/imports`
- `GET /bookings/:bookingId/pnr/imports/:importId`

Permissions are `pnr.convert`, `pnr.apply_sale` and `pnr.apply_booking`; target ownership/folder access is additionally enforced by the service.

## Itinerary output

The UI provides an ERP preview, local date/time, airport details, carrier/codeshare, duration, layover, overnight indicator, cabin/status/baggage and passenger review. It supports copy-to-clipboard and the browser print dialog (including browser Print to PDF). No server-generated PDF, logo catalog, reusable email template or customer email sending is included.

## Migration and test status

Migrations `20261129160000_batch_04_pnr_itineraries` and `20261129163000_batch_04_pnr_product_scope` are additive. The second scopes independent revision chains to optional Booking flight products so a Booking Folder can retain multiple current PNRs. They were applied only to the verified disposable local database `neo_tourism_erp_meta_batch02_test_20261121a`, where all 54 migrations are current. Development, shared and production databases were not migrated.

Automated coverage uses synthetic PNRs only. Parser unit tests and isolated-database Sales/Booking integration tests pass. Interactive browser UAT, production reference-data expansion and real anonymized Amadeus samples remain pending.

## Manual UAT

1. Sign in as a Sales user, open an owned draft Payment Card and add/open an international-flight product.
2. Paste a sanitized Amadeus cryptic PNR, choose the correct travel year and convert it.
3. Review warnings, passenger matches, segment dates, airports, baggage and itinerary output; correct only verified values.
4. Copy and print the itinerary, then apply it. Reapply identical text and confirm no second import is created.
5. Submit the Payment Card and confirm the converter can no longer change it.
6. Sign in as authorized Operations/Admin, open the resulting or an existing Booking and import a revised PNR against its flight product.
7. Confirm both import versions remain visible, the operational itinerary changes, a product issue records the revision, and the original Sales PNR/financial values are unchanged.
8. Repeat with an unauthorized user and confirm preview/apply is rejected.

## Known limitations

- Only the documented Amadeus cryptic subset is supported; real sanitized samples are required before expanding patterns.
- Booking creation date is retained as `null` because no confirmed source format was provided.
- Journey grouping is a reviewable suggestion based on route continuity and a 24-hour connection boundary; the UI does not yet expose a separate drag/re-group control.
- Baggage, meals, terminals, aircraft, SSRs and operating carrier are recorded only when explicit. Passenger-level baggage/service confirmation and verified airline policy links remain deferred.
- Supplier reference changes can use existing Booking references, but the converter does not infer them from unsupported lines.
- Existing issue, document and finance records can hold amendment evidence/fees/refunds; no cancellation/refund formula or automatic financial posting was introduced.
