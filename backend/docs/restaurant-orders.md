# Restaurant order processing (Milestone 24)

Apply migration 010 with `npm.cmd --prefix backend run db:migrate`. Start the
backend and Vite using the existing local setup. No new dependencies, accounts,
operational destinations or fee configuration are supplied by this milestone.
Verification approval stays disabled by default.

## Access and public contract

Every request rechecks the current active restaurant-staff account, current
session, approved restaurant and approved membership in that restaurant. Guests,
students, admins and staff from other restaurants are denied. Revocation takes
effect on subsequent requests, including requests waiting on a restaurant lock.
Mutation requests require JSON, trusted Origin and current `X-CSRF-Token` from
`/auth/csrf`. Cookies use the existing same-origin arrangement.

Base: `/api/restaurants/:restaurantId/orders`.

| Method/path | Request | Response |
| --- | --- | --- |
| GET base | Optional `limit` 1–20 (default 10), `before` order UUID | `{source:"backend",restaurantId,orders,nextCursor}` |
| GET `/:reference` | Opaque `KE-<32 hex>` reference | `{order}` |
| POST `/:reference/accept` | `{version}` | Pending → Accepted, `{order}` |
| POST `/:reference/decline` | `{version,reason}` | Pending → Declined, `{order}` |
| POST `/:reference/ready` | `{version}` | Accepted → Ready, `{order}` |
| POST `/:reference/deliver` | `{version,handoffConfirmed:true}` | Ready → Delivered, `{order}` |

All successful responses are 200 and `no-store`. Unknown query/body fields,
versions outside 1–4, client ownership/status/amount/payment fields and invalid
types are rejected (400). Decline reason is trimmed, required, at most 500
characters and must contain no control characters. Other actions accept no reason.
Delivered requires explicit handoff attestation; it never records cash collection.
No deletion, reopening, refunds, cancellation or payment controls exist.

Missing/cross-restaurant references return the same 404. A cursor from another
restaurant or an unknown cursor returns 400 without exposing its record.
Pagination is newest-first `(created_at DESC,id DESC)`, with an exclusive UUID
cursor resolved server-side inside the authorized restaurant. Limits bound both
headers and their item/history payloads. New arrivals appear on deliberate
first-page refresh; they do not shift an existing older-page cursor. Lists contain
at most 20 orders, with at most the existing 50 item snapshots per order.

Each order has `source`, `schemaVersion:1`, database `id`, public `reference`,
`version`, restaurant/campus/destination snapshots, recipient/contact/handoff
details, item snapshots, integer-minor-unit subtotal/fee/final total, currency ETB,
status, creation time, `paymentMethod:"cash-on-delivery"`,
`paymentCollected:false` and status history. It exposes no student account ID,
email, quote ID, submission key/digest, password/hash, session or verification
data. History response fields are `{status,previousStatus,reason,version,at}`;
actor IDs are persisted for audit but not exposed in these business responses.
Contact/handoff data is private fulfillment data, not public catalog data.

## Versions, history and immutable snapshots

Every transition locks current permissions and the order, compares its version
and previous state, updates status/version, and inserts history in one transaction.
The existing restaurant access helper serializes writes per restaurant; this is
appropriate for the small local project, not a high-throughput fulfillment design.
Stale, duplicate, concurrent-losing or invalid-state decisions return 409
`ORDER_CONFLICT`. Identical repeated transitions do not create duplicate history;
their original version becomes stale. There is no automatic mutation retry.

History records actor, server time, previous/new status, relevant reason and
order version. Existing initial Pending records remain intact. History and item
snapshots are append-only/immutable; an order update can change only status/version
and only through the documented lifecycle. Later menu, profile, destination or
fee changes do not rewrite receipt values. Existing migrations are not edited.

Student receipt and submission-reconciliation reads now return **current** status,
version and history, retaining original receipt snapshots. Reads lock the order
until its history/snapshots have been read, preventing a mixed-version receipt.
Milestone 25 adds owned student history and Pending-only cancellation; merchant actions remain unchanged.

## Merchant UI and uncertain outcomes

`/orders` uses the authenticated backend for real sessions. Multiple memberships
require explicit selection; no first restaurant is silently selected. The isolated
role harness retains the old intercepted merchant screen and legacy Done mapping.
Normal sessions never mount that screen or request Render.

Manual list/detail refreshes show loading, empty, error/retry and last-successful
read times. Failed reads retain loaded information. Decisions use accessible
dialogs, required decline input and explicit delivery confirmation. Duplicate
actions are blocked. Confirmed failures retain drafts; 409/uncertain results block
new decisions until a deliberate read-only current-order check.

A read result is presented as current server state, not proof that this particular
request caused it. If a newer version is observed, the user may adopt it and close
the review. An unchanged version after an uncertain result is **not proof of
failure**; the draft stays reserved and only further reads are offered. Closing
that dialog retains a resumable review. No automatic retries occur.

Changing identity/membership/restaurant clears private restaurant state and aborts
or ignores late responses. Drafts/recovery are memory-only: leaving the route or
refreshing the document loses them. Reopen the order and read current history
before deciding again; version preconditions still prevent stale overwrites.
No extra browser storage of fulfillment details is introduced.

## Verification and remaining work

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run lint
npm.cmd --prefix backend test
$env:PLAYWRIGHT_MODULE_PATH = '<existing absolute playwright/index.mjs path>'
npm.cmd --prefix backend run test:frontend-restaurant-orders
git diff --check
```

Tests use guarded disposable PostgreSQL, synthetic identities/configuration and
intercepted failures. No live/remote services or real personal data are used.
Operational destinations, distance assessment/pricing, delivery procedures,
privacy/retention, production HTTPS/cookies and deployment remain separate work.
This milestone adds no courier, notifications, maps, ETAs, student history,
cancellation, refunds or payment collection. Delivered is a staff attestation,
not independent proof of physical handoff or payment.

## Milestone 25 readiness

Active students now have paginated owned history and current detail/receipt reads,
plus CSRF-protected, versioned Pending-only cancellation. Verification loss does
not revoke access to existing orders/cancellation. Cancelled is distinct from
Declined; Ready remains prepared and Delivered never records payment collection.
Cancellation and merchant acceptance/decline share the order lock, so only one
competing transition commits. Apply migration 011. See the [student history contract](student-history.md).
No operational policy changes, payment controls or deployment are introduced.
