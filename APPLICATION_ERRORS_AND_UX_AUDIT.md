# Premium Collections — Application Errors and UX Audit

## Summary

The app has route-level validation and a backend error middleware, but error policy is distributed across hooks/components rather than centralized. The API layer returns useful status codes, yet some upstream PostgREST details are discarded while the generic `Supabase request failed (HTTP 400)` message is surfaced in UI. Push subscription throttling has an especially direct customer-visible message.

No source or configuration was changed. No repeated push requests, provider calls, or production writes were performed.

## Error handling by layer

### Backend

- Express routes return explicit validation errors for malformed requests, 401/403 for auth/moderation, 404 for unknown `/api` routes or unavailable comment history, 409 for inactive/conflicting live state, 429 for rate limits, and 503 for missing configuration/migrations/storage.
- `SupabaseRestClient` parses the response but throws `SupabaseRestError` with only the HTTP status. It discards PostgREST error code, message, and details.
- The Express error middleware logs method, route path, error class/name and time; it keeps a bounded in-memory recent-error list. It sends `error.message` for status-bearing API errors, otherwise a generic 500 response. It does not include the upstream PostgREST code in its diagnostic event.
- `/api/health/ready` returns 503 for a failed database readiness probe but only checks `live_room_state.room_key`; this is insufficient for the current missing `session_paused` dependency.
- SSE endpoints use 25-second comments/heartbeats; client contexts use fixed-interval polling fallbacks (8 seconds for operations, 10 seconds for session/YouTube). No exponential backoff or unified disconnected-state contract was found.

### Frontend

- `CustomerIdentityApi` maps network and invalid-response errors into customer-specific messages. It treats 401 as “not recognized” and does not perform TikTok login/lookup/verification.
- `SharedLiveSession` and `SharedYouTubeConnection` construct status-bearing errors. Some 400/409 responses display server-provided messages; generic failures include HTTP status.
- `useSharedLiveOperations` reads the server `error` field and throws it into comment/moderation UI. `CustomerCommentsPanel` renders action and pagination errors in alerts.
- `CustomerLiveRoom` pauses customer engagement and gives a generic shared-session-unavailable message if live session status fails.
- `CustomerPushNotifications` displays `push.errorMessage` directly. A server 429 becomes “Too many push-subscription requests.”
- Dashboard components display errors in alerts; Developer dashboard includes `operations.error` directly.

## Findings

### ERR-001 — Technical upstream status can be shown to customers

- **Feature:** Customer comments and push controls; dashboard diagnostics.
- **Severity:** Medium.
- **Observed:** The local browser displayed `Supabase request failed (HTTP 400)`. `CustomerCommentsPanel` renders mutation errors, and the shared operations hook surfaces backend `error`. Push settings show the raw rate-limit error.
- **Expected:** Customers get clear, safe messages with a retry path; staff can access technical context without exposing internal implementation details.
- **Root cause:** Confirmed inconsistent per-feature error parsing and response mapping; the Supabase client strips detailed provider error information, while frontend components display the remaining text.
- **Recommended repair:** Adopt a shared error envelope with stable codes, safe customer copy, retryability, and a correlation ID. Keep upstream code/message in redacted server logs, not customer responses.
- **Verification:** Assert exact UI messages for validation, auth, forbidden moderation, missing schema, not-found, rate-limited, timeout, invalid JSON, and SSE disconnect cases.

### ERR-002 — Repeated push subscription upserts can reach request throttling

- **Feature:** Customer notification welcome/landing screen.
- **Severity:** Medium.
- **Observed:** On each hook mount, `refreshStatus()` reads an existing browser subscription and posts it again. The backend upsert is idempotent but still counts against request limits: 5 per endpoint per minute and 20 per IP per minute. This can yield 429 and is shown directly in the customer UI.
- **Expected:** Existing subscription status can be refreshed without an unnecessary write; throttling should be rare and handled with user-friendly retry guidance.
- **Root cause:** The repeated-write behavior and limiter are confirmed. The exact trigger for the reported “Too many push-subscription requests” incident is **UNCONFIRMED** without request logs/screenshot; shared IPs, repeated mount/revisit, or tabs are plausible triggers, not established history.
- **Dependencies:** Browser permission/subscription state, service worker registration, in-memory server limiter.
- **Recommended repair:** Avoid POST when subscription has not changed, deduplicate concurrent saves, preserve explicit unsubscribe and user opt-in, and add `Retry-After`/retry handling. Do not send repeated production requests to investigate.
- **Verification:** Use mock/test requests to cover remounts, concurrent tabs, shared IP, one genuine subscribe, unsubscribe, and 429 recovery.

### ERR-003 — Fixed polling can amplify a persistent outage

- **Feature:** Session, YouTube, and operations synchronization.
- **Severity:** Medium, operational reliability.
- **Observed:** Shared contexts fall back to fixed 8-second or 10-second polling after SSE errors. A failed request records an error but the periodic schedule continues.
- **Expected:** Reconnect safely without flooding an unavailable backend or masking the persistent outage.
- **Root cause:** Confirmed fixed polling behavior; no backoff was observed in the inspected providers.
- **Evidence:** `src/features/live/useSharedLiveOperations.ts`, `SharedLiveSession.tsx`, and `SharedYouTubeConnection.tsx`.
- **Recommended repair:** Use bounded exponential backoff with jitter, visibility-aware polling, one in-flight request per resource, and clear recovery state. Keep legitimate user actions available when safe.
- **Verification:** Simulate sustained 400/500/network/SSE failure and recovery; verify bounded request rate and eventual state refresh.

## Customer identity and safe language

The identity feature accepts one customer-entered TikTok display name of 1–80 characters and stores local remembered entry where available. It does not validate that name against TikTok. The backend may use `customer_identities` to assign a distinct internal UUID to each device identity. A failed identity endpoint should not be called a TikTok verification failure unless an actual TikTok provider call is observed; no such integration exists in the inspected code.

The referenced identity-failure screenshot was not available in this audit context. No `customer_identities` production schema probe was performed. The exact failure remains unconfirmed.

## HTTP status interpretation guide

| Status | Possible app meaning | Audit guidance |
|---|---|---|
| 400 | Request validation or PostgREST schema/query failure | Inspect route and exact response. One specific 400 is confirmed to be missing `live_room_state.session_paused`; do not generalize it. |
| 401 | Invalid/expired dashboard session or missing recognized customer identity | Check endpoint’s role/device contract. |
| 403 | Developer authorization, blocked/muted viewer, or unsupported access | Distinguish auth from moderation. |
| 404 | Unknown Express API route, stale/missing PostgREST object/RPC, or another service | Exact request is required; no reported 404 was traced. |
| 429 | Rate limit: login, comments, presence, push, or broadcast | Check the specific limiter key and retry policy. |
| 500 | Unhandled backend error | Use correlation ID and safe server logs; do not show internal cause to customer. |
| 503 | Not configured, database migration required, or storage/provider dependency unavailable | Preserve the feature-specific code and actionable safe message. |

## Recommended central error contract

Return a stable envelope such as `{ code, message, retryable, requestId }`. `message` must be suitable for the role and feature. Keep upstream Supabase/YouTube details in structured server logs with secrets and personal data redacted. Clients should map stable codes to localized copy, retain form input when retryable, and provide bounded safe retries. An SSE disconnect should be represented as reconnecting/degraded, not a successful empty snapshot.
