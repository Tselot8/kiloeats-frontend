# Delivery destinations and quotations (Milestone 22)

Verified students can review backend-issued delivery quotations at `/checkout`.
No order is submitted. Restaurants deliver and collect cash on delivery in ETB.
This milestone adds no recipient/contact/instructions storage, payments, maps,
distance measurement, delivery estimates or automatic distance pricing.

## Configuration and setup

Follow [local backend setup](../README.md). Apply migration 008 and start both
servers from the repository root in separate PowerShell terminals:

```powershell
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
# Another terminal:
npm.cmd run dev
```

No operational locations or fees are supplied or seeded. An unconfigured
destination is unavailable and must never be treated as free delivery.
The database has campus drop-offs, restaurant/destination configurations,
versions, quote headers and canonical quote-item snapshots. Existing campuses,
restaurant approvals, coverage, menu records and migration history are preserved.

To configure a dedicated **local development** database, use an interactive
terminal (database credentials remain in ignored `backend/.env`):

```powershell
npm.cmd --prefix backend run delivery:configure
```

The command accepts no arguments and requires typing `CONFIGURE LOCAL DELIVERY`.
Its actions are:

- `list`: show existing drop-off/configuration UUIDs, states and versions.
- `create-dropoff`: enter an existing campus ID, an explicit drop-off label and
  active yes/no. Campus/name duplicates are rejected, ignoring case/outer spaces.
- `update-dropoff`: enter its UUID, current version, same campus, explicit label
  and active yes/no. The command does not relocate it to another campus.
- `create-fee`: enter an approved restaurant UUID, active drop-off UUID,
  explicit **integer minor units** from 0 through 9999, and active yes/no. Type
  `DISTANCE ASSESSED` to acknowledge an operational assessment outside the app.
- `update-fee`: provide the configuration UUID and expected version, keeping
  restaurant/destination identity fixed, then explicitly set the assessed fee
  and active state. Stale versions and duplicate pairs are rejected.

Blank fees are rejected. Zero is allowed only when explicitly entered, never as
a missing-value fallback. The restaurant must cover the destination's campus.
Inactive/missing drop-offs and unapproved/uncovered restaurants cannot receive
fee configuration. The command rechecks the connected local database and current
migrations and rejects production, remote and unrelated database configurations.
It does not create accounts, memberships, approvals or operational seed records.
Configuration tests use explicitly fictional labels/fees in disposable databases;
these examples are not recommended operational values.

The explicit fee is a quotation entered **after an operational distance assessment**.
Neither the command nor the API computes distance or applies distance bands.
The method of assessment, actual drop-offs, operational prices and bands remain
product/operations decisions. No location or fee is invented by this service.

## API contract

All routes use the existing same-origin session cookies and current active
student checks. Quote creation/read-back also requires **current verified**
student status. Mutations require JSON, trusted Origin and the current
`/auth/csrf` token in `X-CSRF-Token`. Identity and verification are checked again
inside the transaction; client roles and student IDs are not accepted.

| Method/path | Request | Success |
| --- | --- | --- |
| `GET /api/student/delivery/destinations` | `?restaurantId=UUID&campusId=ID` | `{source:'backend',restaurantId,campusId,destinations}` |
| `POST /api/student/delivery/quotes` | See command below | `{quote}` |
| `GET /api/student/delivery/quotes/:quoteId` | Own quote UUID; no query fields | `{quote}` with freshly checked validity |

An active unverified student may read configured destinations at API level;
the checkout screen guides them to verification and never mounts quote UI.
Guests, staff and admins cannot use student delivery endpoints. Another
student's quote returns 404 without exposing its contents.

Destination reads expose only active drop-offs with active restaurant fees on
an approved, covered restaurant. Empty is a valid unconfigured list. Unknown
restaurant returns 404; unsupported campus coverage returns 409. Each destination
has `{id,name,campusId,version,configurationVersion}`. No fee is assumed from a
destination list; the quote endpoint determines authoritative amounts.

Quote creation accepts **only**:

```json
{
  "source": "backend",
  "schemaVersion": 2,
  "restaurantId": "BACKEND_RESTAURANT_UUID",
  "campusId": "SUPPORTED_CAMPUS_ID",
  "dropoffId": "CONFIGURED_DROPOFF_UUID",
  "items": [{"itemId": "BACKEND_ITEM_UUID", "quantity": 2}]
}
```

This is a placeholder payload, not seeded configuration. Item IDs are
canonicalized and must be distinct, owned by the specified restaurant, available
and unarchived. Requests support 1–50 distinct lines within the existing 8 KiB
body limit. Quantities must be positive safe integers; aggregate quantities and
amounts must fit the JavaScript safe-integer range. These are technical bounds,
not delivery-pricing policy. Client-supplied prices, totals, student identity,
recipient name, phone and instructions are rejected. Calculation uses exact
integer arithmetic and current PostgreSQL menu prices. Fees are ETB minor units
`0 <= fee < 10000`; the final total is food subtotal plus that explicit fee.

A quote includes `source:'backend'`, quote schema version 1, UUID, owner,
restaurant/campus, destination snapshot/version, configuration version, canonical
item/quantity/name/price/version snapshots, `subtotalMinor`, `deliveryFeeMinor`,
`totalMinor`, `currency:'ETB'`, `paymentMethod:'cash-on-delivery'`, creation/expiry
timestamps, status and invalidation reasons. It stores **no recipient name, phone
or handoff instructions**. It is not an order, payment or delivery commitment.

## Expiry, invalidation and review

Quotes expire **10 minutes after creation** by server time. This is a technical
quotation lifetime, not a delivery estimate. Read-back checks current eligibility,
approval, campus coverage identity, active destination/configuration and their
versions, item availability/archive state and item versions. Coverage deletion
and recreation changes its version; re-enabling a destination/configuration or
re-verifying a student cannot revive an earlier version-bound quote.

Read-back returns original snapshot amounts with `status:'valid'`, `'changed'`
or `'expired'` and `invalidReasons` (`EXPIRED`, `VERIFICATION_CHANGED`,
`RESTAURANT_CHANGED`, `COVERAGE_CHANGED`, `DESTINATION_CHANGED`, `DELIVERY_CHANGED`,
`CATALOG_CHANGED`). Invalid quotes never masquerade as freshly recalculated
quotes. A newly unverified/disabled student is denied read-back entirely.

The frontend requires explicit destination selection and quote requests. Cart,
destination or known configuration changes clear review; server repricing is
displayed with a warning and requires deliberate review of the canonical total.
The cart is not silently rewritten by a quotation. Failed requests retain the
cart and selected destination; failed read-back retains earlier quote amounts
for reference while review is blocked. Missing/inactive configuration is visibly
unavailable. Mutations are never automatically retried. A lost creation response
may have persisted a quote, but no order exists; the student can deliberately
request a new quote. Duplicate in-flight requests are blocked in the UI/client.

`Check current quote` is a read-only validity check; it is not polling or an
order submission. The client also expires review locally. Quotes are kept in
PostgreSQL across backend restart; frontend selection/review/quote IDs stay in
memory and reset on page refresh or identity change. No quote/identity/recipient
data is added to browser storage. Refreshing the page may require an explicit new
quote; known owned IDs remain readable through the documented endpoint.

The non-sensitive backend cart remains persisted separately with its existing
source/schema. Demo carts and operational synthetic services remain isolated:
backend IDs cannot enter demo checkout and demo sources cannot enter this client.
The order-submission control is disabled in normal operation for every quote.
Future order creation must independently recheck eligibility, ownership, quote
expiry, catalog and delivery configuration atomically; a frontend review is not
server authorization or a price guarantee for a future request.

## Checks and remaining decisions

```powershell
npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd --prefix backend test
git diff --check
# Existing local Playwright/Edge only; no dependency installation:
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
npm.cmd --prefix backend run test:frontend-delivery
```

Tests create guarded disposable PostgreSQL clusters, synthetic accounts and
fictional configuration, never persistent operational data. Browser tests block
external requests. Operational fixtures and role controls are not imported by
the production frontend. Remaining decisions include actual supported drop-offs,
distance assessment method/bands, responsibility for updating assessed fees, quote
retention/cleanup and the later order-creation contract. Production HTTPS/cookie
and deployment behavior remain unverified; no deployment is part of this work.
