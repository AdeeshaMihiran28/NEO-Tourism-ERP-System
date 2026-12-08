# Booking confirmations and communications

## Delivered scope

- Booking Workspace generator for versioned Full Payment and internal Deposit drafts.
- Exact rendered subject, sanitized HTML, plain text, warnings, attachments and template version are stored with each communication.
- Data is read from the existing Customer, Passenger, current PNR itinerary, Booking product/special-request, payment, ticket and Sales Advisor records. Supplier cost, profit and internal notes are not included in the customer price summary.
- Authorized template creation, revision, approval and activation. Unsupported placeholders are rejected. Deposit approval/sending remains disabled unless company wording is explicitly approved and configuration is changed.
- Explicit-confirmation, idempotent mock sending; synthetic provider/message/conversation identifiers; failure and expired-auth simulation. `ACCEPTED` is not displayed as delivered.
- Incoming mock replies are matched by provider conversation/message headers plus a known customer email. Subject/name-only matching is forbidden. Unmatched and ambiguous records remain reviewable; no reply becomes approval automatically.
- Immutable customer approval history, checklist evidence links, manual protection/certificate readiness and Admin PC Reply snapshot references.

## Configuration

Use `BOOKING_EMAIL_PROVIDER=disabled` by default. `mock` enables synthetic local sends only. `microsoft_graph` reports configuration readiness but cannot send because a live Graph adapter/OAuth authorization has not been approved or implemented.

See `backend/.env.example` for the non-secret placeholders. Never put tenant secrets, mailbox passwords, bank details, ATOL numbers or customer information in source control.

## API surface

- `GET /booking-confirmations/provider-status`
- `GET|POST /booking-confirmations/templates`
- `POST /booking-confirmations/templates/:templateId/versions`
- `POST /booking-confirmations/templates/:templateId/versions/:versionId/approve`
- `PATCH /booking-confirmations/templates/:templateId`
- `GET /bookings/:bookingId/communications`
- `POST /bookings/:bookingId/communications/generate`
- `POST /bookings/:bookingId/communications/:communicationId/send`
- `POST /booking-confirmations/mock-replies`
- `POST /booking-confirmations/replies/:communicationId/link`
- `POST /bookings/:bookingId/customer-approvals`
- `POST /bookings/:bookingId/checklist/:itemType/evidence`
- `PATCH /bookings/:bookingId/protection`

All routes require JWT authentication, explicit permissions and Booking ownership or `booking.view_all` where applicable.

## Manual UAT

1. On a disposable local database, give an authorized Manager the template permissions and create a Full Payment template using only listed placeholders.
2. Approve its version; confirm Deposit approval is refused while `DEPOSIT_CONFIRMATION_APPROVAL_ENABLED=false`.
3. Open a Booking Folder, generate a draft, review warnings, recipient, attachments, HTML/plain text and verify no supplier cost/profit/passport number appears.
4. In mock mode, explicitly send once and confirm repeated clicks/keys do not create a second send. Confirm the timeline says MOCK and Accepted, not Delivered.
5. Create matched, unmatched, ambiguous and duplicate mock replies. Confirm none automatically records approval.
6. Record reviewed approval evidence; materially revise passenger/itinerary data; generate again and verify renewed-review warning.
7. Link a private document to a checklist item, finalize an Admin PC Reply only after the existing 11-item rules are met, and verify evidence/communications/tickets/protection are preserved in the immutable snapshot.
8. Verify an unrelated Sales Agent cannot view/send/link another owner's communication or private document.

## Blocked and deferred

- Approved Full Payment and Deposit company examples, bank/payment instructions, conditions, travel wording and signature content were not supplied. No legal/commercial wording is seeded.
- Mail hosting is unconfirmed. Microsoft tenant/client/mailbox authorization, least-privilege scopes, secure token storage/refresh, subscriptions and live mailbox testing are blocked on Business/Microsoft administrators.
- ATOL applicability, protected components, reference/issuer, wording and payment/reissue triggers require compliance approval. The ERP records manual evidence only and never issues a certificate automatically.
- Real message delivery, incoming mailbox synchronization, retries/subscriptions, real company-template comparison and browser role-matrix UAT are not tested.
