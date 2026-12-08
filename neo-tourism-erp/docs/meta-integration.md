# Meta integration

Batches 01–04 provide signed webhooks, retained Lead Form/message ingestion, the Live Leads/My Leads dashboard, atomic claiming and an owner-scoped Messenger/Instagram inbox. Live Meta behavior remains unverified until authorized credentials and App Review are available.

## ERP endpoints

- Meta callback (public): `GET/POST /integrations/meta/webhook`
- Connection status (JWT + `integration.meta.view`): `GET /integrations/meta/status`
- Lead conversations (JWT + `lead.view`, owner or `lead.view_all`): `GET /leads/:leadId/meta-conversations`
- Reply (JWT + `meta.message.reply`, owner or `lead.view_all`): `POST /leads/:leadId/meta-conversations/:conversationId/replies`

The verification `GET` returns `hub.challenge` only when `hub.mode=subscribe` and `hub.verify_token` exactly matches `META_VERIFY_TOKEN`. The event `POST` requires a valid `X-Hub-Signature-256` HMAC over the unmodified request body. Invalid or unsigned requests are rejected.

Accepted notifications are classified as Lead Form, Messenger/Instagram message or Messenger/Instagram delivery events. The integration ledger stores only event type and external reference, never raw message bodies. The existing unique integration-event key makes repeated deliveries idempotent.

Status reporting separates:

- `configurationState`: `CONFIGURED` or `MISSING_CREDENTIALS`.
- `verificationState`: `UNVERIFIED` or `LIVE_VERIFIED`. The live state requires an explicit successful connection-verification event; Batch 01 does not create that event and therefore does not claim a live connection.
- `webhookConfigured`: whether App Secret and Verify Token are present.
- `missingCredentials`: variable names only; token and secret values are never returned.

## Environment variables

```dotenv
META_APP_ID=
META_APP_SECRET=
META_VERIFY_TOKEN=
META_PAGE_ACCESS_TOKEN=
META_PAGE_ID=
META_INSTAGRAM_ACCOUNT_ID=
META_GRAPH_API_VERSION=
```

Generate a long random Verify Token and enter the same value in the Meta App Dashboard. Keep the App Secret and Page Access Token in the backend secret store. Do not prefix `META_GRAPH_API_VERSION` with a URL; use the supported version identifier selected for the app (for example, `vXX.X`). Legacy `META_ACCESS_TOKEN` and `META_FACEBOOK_PAGE_ID` aliases remain accepted during transition.

`META_MOCK_ENABLED=true` enables the development marketing-calendar adapter, a deterministic safe Lead Form response using an `example.invalid` address and mock outbound message acceptance. It does not bypass webhook token or signature verification.

## Batch 02 ingestion behavior

- A Lead Form notification contains an identifier, not the complete customer record. The backend asks the separate Meta Graph client for lead details before creating anything.
- Imported leads retain the external lead/form/ad/page identifiers and Meta creation time in `MetaLeadImport`. They use Marketing Medium `Facebook Lead Form` or `Instagram Lead Form`, remain unassigned and retain the existing `NEW`/Pending CRM status.
- Existing customers are linked only by one unambiguous exact email or phone match. Names alone never trigger a merge; conflicting contact matches create a separate Customer for review.
- Messenger and Instagram messages retain channel, conversation/message/sender identifiers, direction, timestamp and text. Exact platform-scoped identity mappings can link a conversation to a Customer and Lead. Unidentified senders remain unlinked.
- Message timestamps update conversation first/last activity correctly even when deliveries arrive out of order. Existing unlinked conversations are linked when a later Lead Form supplies the same platform identity.
- Existing integration-event and Meta record unique constraints prevent duplicate webhook, lead and message records. Transient Graph failures return a retryable error; already imported ERP leads are returned from local storage without asking Meta again.
- Meta payloads and access tokens are not written to logs or integration events. No Meta conversation read endpoint is exposed in Batch 02, so existing CRM authorization remains the only access path.
- ERP records are not automatically deleted when Meta data expires or becomes unavailable. Privacy/deletion requests require an authorized, confirmed retention workflow; Batch 02 does not invent an automatic deletion rule.

## Batch 03–04 Sales workflow

- The Sales Leads page reuses the existing Pending/Live and My Leads APIs. Lead changes are detected through the authenticated detail-free `/leads/updates` cursor every five seconds, with a 30-second fallback. No private lead payload is broadcast.
- Take Lead and double-click claiming call the same atomic conditional PostgreSQL update. Only an unassigned `NEW` Lead can change owner; a competing or repeated claim receives `409 Conflict`. Assignment activity, audit and notification records remain transactional.
- Lead Workspace conversations are visible only to the assigned owner or a user with `lead.view_all`. Replies additionally require `meta.message.reply`, granted by default to Sales, Manager and Super Admin roles through the Batch 04 migrations.
- Outbound messages are created with a client UUID idempotency key. Repeated accepted, pending or unknown requests are not resent. Definite rejections may be retried with the same key; interrupted or ambiguous requests remain `UNKNOWN` to avoid duplicate sends.
- Meta API acceptance is recorded as `SENT`, not `DELIVERED`. Signed delivery webhook events promote matching messages to `DELIVERED`. Incoming messages are `RECEIVED`; rejected calls are `FAILED` and ambiguous calls are `UNKNOWN`.
- The ERP permits ordinary replies only within 24 hours of the latest inbound message. Human Agent tags, ad-origin extensions, marketing messages and conversation-routing takeover are intentionally not used until their permissions and routing state are verified.
- Messenger and the existing Page-linked Instagram/Facebook Login flow use backend-only Graph calls. The newer Instagram Login `graph.instagram.com` flow is not claimed as supported.
- Meta Business Suite outgoing messages are retained when Meta sends a supported `message.is_echo` webhook. Complete Business Suite history backfill, read receipts, reactions, attachments, message edits/deletes and handover/routing synchronization are not implemented.

## Meta Developer setup (manual)

1. A Business Administrator creates or selects the Meta Developer App and completes any required Business Verification.
2. Add the Webhooks, Messenger and Lead Ads/Marketing API use cases or products required by the current Meta App Dashboard.
3. Connect the Facebook Page to the verified business and grant the administrator the Page tasks needed to manage integrations, leads and messages.
4. Use an Instagram Professional account linked to that Facebook Page. Personal Instagram accounts are not supported for this integration.
5. Create/obtain the Page Access Token and record the Page ID and Instagram account ID in the backend secret store.
6. Publish the backend behind a valid public HTTPS certificate. Self-signed certificates are not accepted. Set the callback URL to:

   `https://<backend-host>/integrations/meta/webhook`

7. Configure the Verify Token, verify the callback, then subscribe the Page object to `leadgen` and `messages`. Add only the Messenger/Instagram message fields required by the approved use case.
8. Install/subscribe the app on the Page using the Page access token. Development-mode apps receive only test or app-role activity; production customer activity requires the appropriate live mode, access level and App Review.

Permissions and access to confirm in the App Dashboard before live testing include `leads_retrieval`, `pages_manage_metadata`, `pages_messaging`, `pages_read_engagement`, `pages_show_list`, `instagram_basic` and `instagram_manage_messages`. Confirm the Page/Instagram account's messaging task and conversation-routing ownership before enabling replies. The exact set depends on the enabled Meta use cases and can change; request only those actually used. Business Admin/Page task authorization, App Review and Business Verification cannot be completed from the ERP.

Official references:

- [Meta Webhooks getting started](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- [Webhooks for Leads](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-leadgen/)
- [Webhooks for Pages](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/)
- [Page Conversations permissions](https://developers.facebook.com/docs/graph-api/reference/page/conversations/)
- [Page Messages API](https://developers.facebook.com/docs/graph-api/reference/page/messages/)
- [Instagram Messaging](https://developers.facebook.com/documentation/business-messaging/instagram-messaging)

## Local mock verification

Use dummy local values, never real credentials:

```powershell
$env:META_APP_SECRET = "local-test-secret"
$env:META_VERIFY_TOKEN = "local-verify-token"
npm.cmd test -- --runInBand src/integrations/meta/meta-webhook.service.spec.ts
```

With the backend running on port 3001, verify the challenge:

```powershell
curl.exe "http://localhost:3001/integrations/meta/webhook?hub.mode=subscribe&hub.verify_token=local-verify-token&hub.challenge=12345"
```

For a signed POST, the signature must be generated from the exact UTF-8 bytes sent in the request:

```powershell
$body = '{"object":"page","entry":[{"messaging":[{"message":{"mid":"mock-message-1"}}]}]}'
$key = [Text.Encoding]::UTF8.GetBytes("local-test-secret")
$bytes = [Text.Encoding]::UTF8.GetBytes($body)
$hmac = [Security.Cryptography.HMACSHA256]::new($key)
$signature = "sha256=" + [Convert]::ToHexString($hmac.ComputeHash($bytes)).ToLowerInvariant()
curl.exe -X POST "http://localhost:3001/integrations/meta/webhook" -H "Content-Type: application/json" -H "X-Hub-Signature-256: $signature" --data-raw $body
```

The first delivery reports one accepted event. Repeating the identical request reports one duplicate. Live Graph API behavior remains unverified until authorized Meta credentials are available.

## Batch 04 manual UAT

1. Open Sales Leads in two Sales Agent sessions and double-click the same Live Lead. Confirm one moves to My Leads and the other receives the already-taken message.
2. Confirm the losing agent cannot open the claimed Lead or its Meta Inbox; confirm the owner and an authorized Manager can open the conversation.
3. With `META_MOCK_ENABLED=true`, reply from Messenger and Instagram test conversations. Confirm the message appears once as Sent and a repeated click/request does not duplicate it.
4. Replay a signed delivery webhook and confirm Sent changes to Delivered. Replay it again and confirm no duplicate message appears.
5. Confirm a conversation with no inbound message in the past 24 hours disables replies.
6. With real authorized credentials, repeat the flow using Meta app-role users first. Confirm recipient eligibility, Page/Instagram routing ownership, webhook echoes and delivery callbacks before any production rollout.
