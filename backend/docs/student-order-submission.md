# Student order submission and receipts (Milestone 23)

Apply migration 009 with `npm.cmd --prefix backend run db:migrate`, then start
the backend and Vite as described in [setup](../README.md). No destinations,
fees, approved students or orders are seeded. The local manual verification
approval policy remains disabled by default. Do not enable it in production.

## Contract

All endpoints require an active student session. Mutations additionally require
current verified enrollment, trusted Origin, JSON and the latest
`X-CSRF-Token` obtained from `/auth/csrf`. Identity is always session-derived.
There is no public receipt endpoint or order-list endpoint.

`POST /api/student/orders` accepts only:

```json
{
  "source": "backend",
  "quoteId": "<owned backend quote UUID>",
  "operationKey": "<student-scoped UUID>",
  "delivery": {
    "recipientName": "<1–120 characters>",
    "contactPhone": "<7–15 digits, optional leading +, spaces, parentheses or hyphens>",
    "handoffInstructions": "<optional, at most 500 characters>"
  }
}
```

Text is trimmed. Control characters are rejected (instructions may contain
newlines/tabs). Phone syntax does not verify phone ownership. No client prices,
status, student ID, restaurant ID, role or privileged fields are accepted.

The 200 response is `{receipt}`. It includes `source: "backend"`,
`schemaVersion: 1`, an opaque `KE-<32 lowercase hex>` reference, quote and
operation UUIDs, owner/context IDs, restaurant and destination name snapshots,
item names/images/quantities/unit prices/line totals, food subtotal, delivery
fee and final total in integer ETB minor units, `currency: "ETB"`, delivery
details, `createdAt`, and one initial `Pending` history entry. Payment method is
`cash-on-delivery`, `paymentCollected: false`. Submission does not collect money. Milestone 24 connects separate staff fulfillment
transitions; new creation starts Pending, while idempotent replay returns the same
order with its current status/history.

`GET /api/student/orders/:reference` returns the same owned `{receipt}` even
after quote expiry or backend restart. Missing and cross-student references
both return 404. Current students may read their existing receipt after
verification revocation; disabled accounts and other roles are denied.

`GET /api/student/order-submissions/:operationKey` is read-only recovery:

- `{state: "confirmed", operationKey, receipt}` for a committed operation;
- `{state: "processing", operationKey}` while its transaction lock is held;
- `{state: "unresolved", operationKey}` if no committed result is visible.

Unresolved is **not proof of failure**: a delayed original request may still
arrive. Check again deliberately; never automatically repeat the mutation.
Current verification is not required for read-only recovery. No recipient data
is returned unless an owned receipt is confirmed.

## Atomicity and concurrency

One transaction locks current user/session/verification, the quote, restaurant,
coverage, drop-off, delivery configuration and menu rows through commit. Quote
versions and current eligibility are rechecked; expiry is checked again after
lock waits. An affecting update committed first invalidates the quote; an update
waiting behind submission can only take effect after that accepted snapshot is
stored. Request a new quote and deliberately review it after a 409 QUOTE_INVALID.
Accepted totals are never silently changed.

Student/operation advisory locks serialize duplicate keys. Identical normalized
content returns the original receipt, including after quote expiry; changed
content returns 409 OPERATION_CONFLICT. The unique quote constraint and quote
lock permit at most one order across different keys (409 QUOTE_USED for the
loser). Snapshots, initial status and operation digest are committed atomically.
The operation record stores a SHA-256 digest, not another copy of handoff data.

## Browser recovery and personal data

`/checkout` supports backend carts only, current verified sessions, reviewed
unexpired quotes and valid delivery input. No write retries occur. Confirmed
failure preserves the draft and cart; invalid/used quotes require a new quote.
Uncertain responses navigate to `/checkout/recovery` for read-only checks.
`/checkout/receipt/:reference` survives reload/restart without demo services.
Student history and Pending-only cancellation are connected in Milestone 25; staff processing remains connected through Milestone 24.

Recipient name, contact phone and instructions stay in memory before submission
and are stored only in the private database order afterward. They are not placed
in URLs, browser storage, quote records or application logs. The browser saves
only owner/operation/quote/cart-version UUIDs in owner-scoped sessionStorage,
before writing. If recovery storage cannot be written, no order is submitted.
Refreshing loses unsubmitted personal input. Closing/clearing browser storage
can lose the recovery handle; retain the private receipt link. There is no
history-based recovery yet. Unresolved operations cannot be abandoned/retried
through the UI in this milestone.

Backend cart snapshots retain their non-sensitive version UUID in localStorage.
Confirmed orders clear only that version, also checking saved storage to protect
newer same-tab/other-tab changes. Same-data read checks preserve the version;
explicit mutations rotate it, including changing quantities away and back.
Storage uncertainty keeps the cart conservatively. This is browser coordination,
not cross-tab transactional storage. Cart changes never affect a saved receipt.

Receipts contain necessary personal delivery data. Access is owned and responses
are no-store; retention, deletion, support access and backup policies remain
undecided. Foreign keys currently prevent deletion of referenced context records.
Production HTTPS/cookies, deployment hardening, merchant processing, payment,
history and operational distance pricing are outside this milestone.

## Verification commands

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run lint
npm.cmd --prefix backend test
# Existing local Playwright installation required; no new dependency:
$env:PLAYWRIGHT_MODULE_PATH = '<absolute path to playwright/index.mjs>'
npm.cmd --prefix backend run test:frontend-order-submission
git diff --check
```

Tests and the browser script create guarded disposable PostgreSQL clusters and
synthetic accounts/configuration. They never load an operational database,
contact legacy services, create real people or enable production fixtures.

## Current receipt lifecycle (Milestone 24)

Owned receipt/reconciliation reads now add `version` and return current status
and history, with `{status,previousStatus,reason,version,at}` entries. Initial
Pending is followed only by versioned staff transitions. Immutable item/financial/
delivery snapshots and `paymentCollected:false` are unchanged. See the
[restaurant contract](restaurant-orders.md). Real history-list and cancellation
integration remain unavailable.

## Milestone 25 readiness

Active students now have paginated owned history and current detail/receipt reads,
plus CSRF-protected, versioned Pending-only cancellation. Verification loss does
not revoke access to existing orders/cancellation. Cancelled is distinct from
Declined; Ready remains prepared and Delivered never records payment collection.
Cancellation and merchant acceptance/decline share the order lock, so only one
competing transition commits. Apply migration 011. See the [student history contract](student-history.md).
No operational policy changes, payment controls or deployment are introduced.
