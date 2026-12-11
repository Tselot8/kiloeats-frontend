# Public catalog and backend cart (Milestone 19)

Guests and students can browse current PostgreSQL data. These public GET routes
do not load, create or update sessions; they work independently of authentication.
Only approved restaurants and their configured campus coverage are exposed.
No schema migration is necessary: migrations 001–005 already supply the fields.

## API contract

| Endpoint | Success |
| --- | --- |
| `GET /api/public/campuses` | 200 `{campuses:[{id,name}]}` from configured campus records |
| `GET /api/public/restaurants?campus=<campus ID>` | 200 `{campusId,restaurants:[restaurant]}`; approved and serving that campus only |
| `GET /api/public/restaurants/:restaurantId/menu?campus=<campus ID>` | 200 `{campusId,restaurant,items:[item]}`; only non-archived items, including unavailable ones |

A restaurant is exactly `{id,name,location,openingHours,cuisineType,campusIds}`.
Nullable business fields are empty strings, not fabricated information. Coverage
includes all configured campus IDs for that approved restaurant. No staff, account,
verification, business-contact email, approval status, profile/menu version,
creation operation or internal timestamp is returned. There is no restaurant image
or description column: cards show existing cuisine/location text and an intentional
image fallback. Editorial photos remain credited illustrations. No photo or claim
is invented for a business.

An item is exactly `{id,name,description,priceMinor,image,isAvailable}`. IDs are
stable database UUIDs; `priceMinor` is an integer number of ETB cents, never a
floating amount. Availability is boolean. Archived items are excluded, while
temporarily unavailable items remain visible and cannot be added to the cart.
Image references retain the existing validated http(s)/blank contract. The server
does not fetch URLs or add uploads. Restaurant/menu responses use a read-only
repeatable-read transaction so approval, coverage and foods share one snapshot.
Another read is needed to observe later changes; this is not a stock reservation.

Errors use the existing `{error:{code,message}}` envelope:

- 400 `INVALID_CAMPUS_QUERY`: missing/multiple/ill-formed campus or unknown query
  fields; `/campuses` accepts no query fields.
- 404 `CAMPUS_NOT_FOUND`: campus is not configured. The frontend supports the four
  agreed IDs: aau-4k, aau-5k, aau-6k, yared-music-school.
- 404 `RESTAURANT_NOT_FOUND`: invalid/missing/unapproved restaurant, with no way to
  distinguish a hidden pending/rejected business from an unknown UUID.
- 409 `CAMPUS_NOT_SERVED`: approved restaurant does not cover the selected campus.
- Generic 500/database failure is an error, never a successful empty list.

An approved restaurant with no active foods gives a genuine empty `items` array;
a campus with no approved covered restaurants gives an empty `restaurants` array.
All responses are no-store; the client sends GET only, `credentials:'omit'`, no
CSRF proof and no session mutation. Same-origin `/api` proxy configuration is reused;
trusted Origin handling permits GET only. No new CORS deployment arrangement.

## Frontend boundary and state

`src/utils/publicBrowsing.js` implements the existing asynchronous
`listRestaurants` / `getRestaurantMenu` boundary plus `listCampuses`. It validates
envelopes, IDs, coverage, money, booleans and image references, strips unknown
fields, and supports cancellation/timeouts. `/browse` and `/restaurant/:id` use it
in normal operation; URL campus selection, direct links and browser history are
preserved. Loading, empty, missing/unavailable, malformed, network and HTTP failures
are visibly different. There is no fallback to demo data after API failure.

Explicit isolated identity providers retain the separate demo browsing service,
catalog and storage. Neither URL/storage roles nor backend identity payloads can
select that provider. Operational harnesses remain outside production imports.

## Cart data and reconciliation

The normal cart uses `kiloeats.cart.v2`, with an explicit source/schema:

```json
{
  "source": "backend",
  "schemaVersion": 2,
  "restaurantId": "<restaurant UUID>",
  "restaurantName": "<last confirmed name>",
  "campusId": "aau-4k",
  "items": [{"itemId":"<item UUID>","name":"<last confirmed name>","quantity":2,"unitPriceMinor":18029}]
}
```

Only this non-sensitive snapshot is stored; no photo URL, account/session detail,
password, delivery detail or verification evidence. Restore validates source,
schema, UUIDs, quantities/prices and safe integer totals. Malformed/foreign-schema
saved data is not loaded or migrated. A later explicit cart change can replace it.
This is browser-local, best-effort storage without cross-tab synchronization.

The earlier `kiloeats.demoCart.v1` remains separate and untouched. Normal operation
offers an accessible, deliberate discard confirmation, with cancel preserving it.
Old demo IDs are never interpreted as backend IDs. New backend carts can coexist
with the old saved demo cart until the user discards it.

`src/utils/backendCart.js` owns the memory controller. Restored contents begin
unvalidated. Initial load, cart-page entry, explicit recheck and focus/visibility
rechecks read the current public menu. Adds and confirmed restaurant/campus
replacement also re-read it. Price changes show old/new prices; unavailable,
archived/missing items are removed with notices. Confirmed missing/unapproved
restaurants or lost campus coverage clear affected cart items with an explanation.
Browsing another campus alone never changes cart identity or quantities.

Network/HTTP/malformed-response failures keep the stored cart and prices intact,
mark them **unvalidated saved snapshots**, and offer read-only recovery. No failed
read writes an empty cart over saved data. Quantities, line totals and food subtotal
use integer minor units. Duplicate asynchronous adds/replacement checks are blocked.
Storage read failures prevent overwriting unreadable data; write failures retain
memory state and explain refresh limitations. No automatic mutation retries exist
because cart/catalog operations make no server writes.

Checkout is disabled in the normal cart, including when validation succeeds.
The food subtotal excludes unquoted delivery and is not a final payable amount.
Synthetic checkout/order services reject backend-source/versioned carts; isolated
demo providers read only their own old-format catalog/storage. No backend IDs or
stored carts are silently migrated into synthetic order services.

## Setup, tests and remaining work

Use [backend setup](../README.md) and [frontend proxy setup](../../docs/frontend-auth.md).
No new environment variable, dependency or migration is required. From root with
a dedicated local backend/.env:

```powershell
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
# In another terminal:
npm.cmd run dev

npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd --prefix backend test
git diff --check

# Optional existing local Playwright tool; no application dependency added:
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
npm.cmd --prefix backend run test:frontend-browsing
```

Development seeds remain disabled/pending and do not imply approved partners.
An empty approved catalog is expected until explicit local synthetic approved
restaurants/coverage/menu records exist. Browser runners provision these only in
marked disposable PostgreSQL and clean up their owned servers/database processes.
Actual staff UI saves are verified against student reads; outages/malformed
responses are explicitly intercepted. No Render service or remote DB is contacted.

Operational fixture services remain excluded from production. Production HTTPS,
cookies and reverse-proxy deployment are unverified. Approval/review workflows,
verification submission, real checkout/orders and delivery remain unimplemented.
Agree drop-offs, distance measurement/bands and fees (strictly below 100 ETB),
handoff rules and server ordering contracts before enabling checkout. Browsing
or adding to this cart does not place an order or promise delivery.
