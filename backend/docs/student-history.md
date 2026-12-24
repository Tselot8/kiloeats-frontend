# Student order history, progress and cancellation (Milestone 25)

Apply migration 011 with `npm.cmd --prefix backend run db:migrate`, then start
the local API and Vite using existing setup. No additional dependencies or
environment flags are needed. Operational delivery configuration is not seeded;
verification approval remains disabled by default.

## Endpoints

All routes require a current active **student** session. Ownership comes only
from that session. Verification loss does not prevent reading existing orders
or cancelling eligible Pending orders; disabled accounts, guests and other roles
are denied. New checkout/submission still requires current verification.

| Method/path | Request | Response |
| --- | --- | --- |
| GET `/api/student/orders` | Optional `limit` 1–20, default 10; `before` owned public order reference | `{source:"backend",studentId,orders,nextCursor}` |
| GET `/api/student/orders/:reference` | Existing opaque `KE-<32 lowercase hex>` reference | Existing owned `{receipt}` |
| POST `/api/student/orders/:reference/cancel` | `{version}` only, JSON, trusted Origin and fresh `X-CSRF-Token` | Updated owned `{receipt}` |

Responses are `no-store`. History orders use the existing private receipt shape:
immutable restaurant/campus/destination, recipient/contact/handoff, item/quantity/
minor-unit price and total snapshots alongside current status, version and
chronological `{status,previousStatus,reason,version,at}` history. Payment method
remains cash on delivery; `paymentCollected:false` means collection is not
recorded by this application. Delivered does not establish payment collection.

Pagination is newest-first `(created_at DESC,id DESC)`. The cursor is an exclusive
**public order reference**, looked up under the session's student, not a timestamp
rounded in the browser or a client-selected student ID. New arrivals appear on
first-page refresh without shifting an older-page cursor. Unknown/foreign cursors
return the same 400. Missing/cross-student detail and cancellation references both
return 404 without revealing contents. Unknown query/body keys, unsafe versions,
demo IDs, ownership/status/price fields and invalid cursors are rejected.
Lists contain at most 20 receipts, each bounded by the existing 50-item limit.

## Cancellation and history

Only `Pending → Cancelled` is added. Cancelled and Declined remain separate
terminal outcomes; neither is a delivery completion. Merchant actions remain
Pending → Accepted/Declined, Accepted → Ready, Ready → Delivered. Ready means
prepared. No merchant cancellation endpoint, reopening, deletion, refunds or
payment-collection behavior is added.

Cancellation rechecks active user/session and CSRF in its transaction, locks the
owned order `FOR UPDATE`, compares the supplied version and Pending state, updates
status/version, and appends actor/time/previous/new status history atomically.
It uses the **same order row lock** as restaurant acceptance/decline. Exactly one
competing decision wins; duplicate/stale/losing transitions return 409
`ORDER_CONFLICT` and do not append another decision. History stays append-only.
The snapshot guard permits the new status transition but still rejects changes to
financial/item/delivery data. Migrations 001–010 remain unchanged.

Reads hold order locks until snapshots/history are assembled, so they do not mix
versions. Current ownership and account access are checked on every operation;
cached frontend verification is never an authorization decision. Receipts and
history persist across reload/backend restart, including cancelled orders and
receipts whose original restaurant/menu/delivery configuration later changes.

## Frontend and uncertain outcomes

`/student/orders` shows owned pages with manual refresh, loading, empty,
error/retry and last-successful-update states. `/student/orders/:orderReference`
shows the receipt and progress timeline with a Pending-only cancellation control.
Checkout confirmation links to both persistent screens; its existing receipt and
submission-recovery routes remain available. Returning from detail retains the
in-memory history cursor; Refresh orders deliberately starts at the newest page.

Failed reads retain prior validated data and timestamps. Successful cancellation
updates displayed data only after a canonical response. Late reads cannot regress
a known newer order version. An accessible modal provides initial focus, contained
Tab navigation, Escape dismissal when not submitting and focus restoration.
Confirmed failures keep the order and allow deliberate recovery. Duplicate writes
are blocked and mutations are never automatically retried.

An uncertain result or 409 reserves that cancellation in memory. **Check
cancellation result** reads the existing owned receipt, including after navigating
through history and back. A newer version is presented as current server state,
not proof that this particular HTTP request caused it. An unchanged version does
not prove failure, so the reservation remains and further reads are offered.
This is version-based reconciliation, not a separate cancellation-operation ledger.

The owner-scoped provider clears private history, receipts and cancellation state
on logout/account changes and ignores late responses. Temporary identity loading
hides protected content; verification changes keep the same student owner scope.
No delivery/contact details, cancellation evidence or tokens enter browser storage
or URLs. Recovery is **memory-only**: full refresh/route departure from the app
loses the reservation. Read current server history before another deliberate
decision; version checks still prevent duplicate committed transitions.

The existing `DEMO-*` history/service remains only in the explicitly isolated role
harness. Normal routes use backend IDs/data, never Render or fixture fallback.
Demo IDs cannot enter the backend client. Test/provisioning controls remain outside
production. No real accounts, documents or operational configuration are created
by verification scripts.

## Local verification

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run lint
npm.cmd --prefix backend test
$env:PLAYWRIGHT_MODULE_PATH = '<existing absolute playwright/index.mjs path>'
npm.cmd --prefix backend run test:frontend-student-history
git diff --check
```

Tests use fresh guarded disposable PostgreSQL clusters and synthetic accounts.
The browser suite covers checkout → history → restaurant Ready/Delivered →
student refresh, separate cancellation, stale/uncertain recovery, ownership,
verification loss, keyboard focus, pagination, refresh and four viewport widths.

No notifications, maps, ETAs, courier accounts, payment collection, refunds,
uploads or deployment are added. Production HTTPS/cookies, operational delivery
procedures and privacy/retention policies remain unverified or undecided. The
existing bundle-size advisory is retained rather than hidden or broadly refactored.
