# KiloEats frontend

React 18, React Router 7, and Vite 6 frontend for KiloEats, a university food
delivery project. The existing interface primarily manages restaurant menus,
incoming orders, and restaurant profiles. Guests and students can browse approved
PostgreSQL restaurants/menus by campus and prepare a persisted backend-catalog
cart. Separate isolated harnesses retain demo browsing, cart and verified synthetic checkout;
signup/login/logout and identity are connected to the local session backend.
Restaurant staff can view/edit approved assigned profiles and individual menu items through the new backend.
Admins can review existing restaurant records and assign/revoke eligible staff memberships.
Student verification requests, history and admin decisions are now persisted; enrollment approval is disabled by default. Verified students can review explicitly configured delivery quotations. Verified students can submit accepted backend quotes and retrieve durable private receipts. Restaurant staff can process owned backend orders through explicit, versioned transitions. Evidence upload and payment collection remain unavailable. Students can read persistent owned history and cancel Pending orders.

## Local backend, authentication, profiles, menus, browsing and admin access (Milestones 14–25)

The separate [backend setup guide](backend/README.md) documents the new local-only
Express/pg API, PostgreSQL migrations, synthetic disabled-account seeds, Windows
PowerShell setup and disposable PostgreSQL tests. Registration,
login/logout, sessions and role checks are documented in the
[authentication contract](backend/docs/authentication.md), alongside `/health`
and `/ready`. It does not replace the legacy merchant service
and is connected through dedicated authentication, profile and menu clients. Real sessions
cannot enable legacy merchant requests or synthetic operational services.
Server configuration stays in `backend/.env`, never in public `VITE_*` values.
See the [identity/schema mapping](backend/docs/contracts.md) for
remaining server-enforcement requirements. See [frontend authentication setup](docs/frontend-auth.md)
for exact two-terminal commands, proxy/cookie settings, the role/readiness matrix,
and isolated full-stack browser verification.
The [Milestone 17 profile contract](backend/docs/restaurant-profiles.md) documents
ownership, editable fields, conflicts, draft recovery and the profile browser command.
The [Milestone 18 menu contract](backend/docs/restaurant-menus.md) documents item operations,
archival, ETB minor units, creation keys, version checks and read-only reconciliation.
The [Milestone 19 public catalog/cart contract](backend/docs/public-catalog.md) documents
public reads, approval/coverage visibility, cart versioning and offline recovery.
The [Milestone 20 admin contract](backend/docs/admin-restaurant-access.md) documents
versioned restaurant decisions, explicit staff assignment/revocation and durable audit.
The [Milestone 21 verification contract](backend/docs/student-verification.md) documents
student requests/history, pending-only admin decisions and the disabled-by-default
server approval policy. No evidence collection is implemented.
The [Milestone 22 delivery contract](backend/docs/delivery-quotes.md) documents guarded
local drop-off/fee configuration, verified-student quotations, 10-minute expiry,
version invalidation and read-only checking. Run `npm.cmd --prefix backend run db:migrate`
before starting the backend. No operational destinations or fees are seeded.

The [Milestone 23 submission contract](backend/docs/student-order-submission.md) documents
verified-student submission, transaction locks, idempotent operation keys, durable
private receipts and read-only uncertain-outcome recovery. Apply migration 009
before starting the server. Delivery details are never stored in browser storage.

## Prerequisites

- Node.js 22.x and npm 10.x (verified with Node 22.14.0 and npm 10.9.2).
- A modern browser. Network access is needed to install dependencies and load
  the configured remote API and external food images.

## Setup

Run from the repository root:

```sh
npm ci
npm run dev
```

Open `http://127.0.0.1:5173`. Vite uses a strict port so its origin stays in the
backend's explicit trusted-origin list. On Windows, use `npm.cmd` in place of
`npm` if PowerShell blocks the npm script.

Use `npm ci` to reproduce `package-lock.json`. Normal browsing/cart now require
the separate local PostgreSQL backend and its server-only configuration. Follow
[backend setup](backend/README.md), run `npm.cmd --prefix backend run db:migrate`
and `npm.cmd --prefix backend start` in another terminal. Vite proxies `/auth`
and `/api` locally. Without that backend, catalog errors are shown with no demo
fallback, and identity is unavailable rather than a fabricated guest.

## Merchant API configuration

Legacy menu, order and profile helpers share `VITE_API_BASE_URL`, resolved in
`src/utils/config.js`. If unset or blank, it defaults to the existing public
service, `https://kilo-eats-backend.onrender.com`.

To override it, copy `.env.example` to `.env.local` and set the public API URL:

```dotenv
VITE_API_BASE_URL=https://api.example.invalid
```

This is a placeholder; substitute your actual service address. Absolute HTTP(S)
URLs may include a path prefix; trailing slashes are removed. Credentials, query
strings, and fragments are rejected with a visible configuration error instead
of crashing the app or silently falling back. Restart Vite after changing the
setting; rebuild production assets to change a production API URL. Preview uses
the value baked into the build, not a runtime server setting.

**All `VITE_*` values are public browser code. Never put secrets, passwords, API
keys, or private tokens in them.** Local `.env` files are ignored by Git; only
the placeholder example is tracked. The API must permit the frontend origin
through CORS, including existing PATCH/DELETE requests. Vite provides no API
proxy for that service. Authentication and real profiles instead use separate
same-origin `/auth` and `/api` proxies to the local backend; changing VITE_API_BASE_URL
cannot enable them. Real sessions never mount the legacy components.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server with hot reload. |
| `npm run build` | Build production assets into `dist/`. |
| `npm run lint` | Check JavaScript and JSX with ESLint. |
| `npm test` | Run all isolated regression tests; no live requests or credentials. |
| `npm run test:menu` | Run legacy fixture and authenticated menu client/controller tests: selection, validation, drafts, conflicts, creation recovery and identity races. No live requests. |
| `npm run test:orders` | Run isolated order parsing, transition, mutation, and read-back regression tests. No live requests are made. |
| `npm run test:profile` | Run legacy fixture tests plus new profile client, selection, draft, conflict, uncertainty and identity-race tests. No live requests are made. |
| `npm run test:auth` | Run isolated auth validation, payload, availability, and adapter-failure tests. No live requests are made. |
| `npm run test:reliability` | Check API URL validation and distinguish HTTP, malformed, network/body-download, timeout, and empty-data outcomes. |
| `npm run test:browsing` | Check public read parsing/failures, backend cart versioning/reconciliation/separation, plus isolated demo browsing. |
| `npm run test:cart` | Check quantities, integer money, replacement confirmation, restoration, catalog changes, and storage failures. |
| `npm run test:identity` | Check identity/route rules, verification states, safe returns, student-only signup payloads, and isolated role-network behavior. |
| `npm run test:admin` | Check synthetic review access, decisions, stale/duplicate actions, resubmission history, and restaurant-specific staff assignment. |
| `npm run test:checkout` | Check verified-student access, delivery validation, quote binding/expiry, catalog changes, integer totals, idempotency, uncertainty and cart revisions. |
| `npm run test:student-orders` | Check checkout/history continuity, ownership, receipt/status parsing, pending-only cancellation, races, uncertainty and reset/missing-order behavior. |
| `npm run preview` | Serve the existing production build locally, normally on port 4173. Run the build first. |

Preview is for local verification, not a production server.
Production hosting must serve `index.html` for client
routes so direct links and refreshes work.

## Existing routes

| Route | Screen |
| --- | --- |
| `/` | Assigned backend menu cards, item creation, availability and confirmed archival. |
| `/edit-menu` | Select/edit backend items by stable UUID, with versioned drafts and conflict recovery; `?item=<id>` supports direct selection. |
| `/orders` | Owned backend orders, explicit restaurant selection, pagination, versioned accept/decline/ready/deliver confirmations and read-only recovery. No deletion or payment controls. |
| `/profile` | Backend-backed assigned profiles, explicit membership selection and accessible versioned editing/recovery. |
| `/signup` | Student registration through the local session backend with one of the four campuses; new accounts remain unverified. |
| `/login` | Shared session-backed login; server-derived role destination. |
| `/browse?campus=<id>` | Approved PostgreSQL restaurant discovery with URL-based campus selection. |
| `/restaurant/:restaurantId?campus=<id>` | Current approved restaurant menu, configured campus coverage, availability and campus-preserving return link. |
| `/cart` | Single-restaurant/campus backend-catalog cart, current-data rechecks, source/versioned persistence and an entry to delivery quotation. |
| `/checkout` | Verified students select configured destinations and review expiring backend quotations and submit once for a durable cash-on-delivery receipt. The isolated role harness keeps its separate synthetic checkout/receipt. |
| `/checkout/recovery` | Owned read-only reconciliation of a saved uncertain backend operation; no automatic mutation retries. |
| `/checkout/receipt/:reference` | Persistent owned backend receipt, item/destination snapshots, initial Pending status and unpaid cash-on-delivery total. |
| `/student/orders` | Paginated persistent owned history for active students, including after verification loss; separate in-memory demo in the isolated harness. |
| `/student/orders/:orderReference` | Owned persistent receipt/progress, manual refresh and versioned Pending-only cancellation; separate demo route in the isolated harness. |
| `/account` | Student account and verification status; student identity required. |
| `/admin?section=restaurants` | Active admins review existing records and assign/revoke existing staff through versioned, audited backend operations. |
| `/admin` or `/admin?section=students` | Current admins read/review persistent student requests; approval disabled by default; isolated synthetic harness retained. |
| Any unknown path | Accessible not-found screen with public browsing/cart recovery, or Menu/Orders for assigned staff. |

Navigation follows the current frontend identity: public browsing/cart for
everyone, student account for students, Menu/Orders/Profile for assigned staff,
and the admin entry for admins. Shared login uses the local session backend.
Frontend gates prevent denied components from mounting; they do not secure the
backend or establish restaurant ownership. Real staff/admin identities see explicit
unavailable-service views for unfinished operations. Only the new staff profile
and individual-menu services are enabled; legacy operational components never mount for real sessions.

Client-side page navigation updates the document title and focuses the new page
heading. Initial direct loads preserve normal keyboard entry through the skip
link; query-only menu selections preserve form focus. Active navigation follows
the router's case/trailing-slash matching.

## Backend limitations

- Retained legacy menu/order/profile adapters use the configurable public service above only in isolated fixtures.
  Endpoint contracts remain in `src/utils/api.js`; shared transport handles
  timeouts, cancellation, HTTP failures, and JSON syntax errors without retries.
  Interrupted JSON downloads remain network/timeout failures. The current read
  contracts are `GET /item` returning `{ item: { menu: { menuItems: [...] } } }`,
  `GET /orders` returning `{ orders: [...] }`, and `GET /restaurant` returning
  a flat restaurant object. These reads returned HTTP 200 during baseline
  verification; availability and data depend on that external service.
- Those legacy menu/profile save helpers and order mutations can make PATCH/DELETE requests.
  Their persistence and behavior have not been verified. Do not use these
  controls against shared data without intending to change it.
- Legacy signup referenced `http://localhost:3007/restaurant` or `/customers`
  and `http://localhost:3009/register`. Those services have no implementation
  here, read-only probes failed, and no usable registration/login/session
  contract was found. These requests and the client-side email-list check are
  no longer made. Milestone 16 uses only the documented `/auth` endpoints on the
  separate local backend; it never uses those legacy registration URLs.
- Menu, order, and profile reads surface HTTP, connection, timeout, and
  malformed-response errors with a retry action. Failed requests are distinct
  from genuinely empty or unavailable data.
- Footer contact details and general social links remain sample content;
  verify them before treating them as public business information.
- The root JSON files are sample data, not automatically loaded fallbacks.
  Although `json-server` is declared, no script launches it, and `server.js`
  is empty. No backend, database, or authentication server runs with Vite.
- External food images can fail independently of the frontend or API; one
  image was blocked with `net::ERR_BLOCKED_BY_ORB` during verification.
  Menu images now show an accessible placeholder for missing or failed images.

## Menu management and remaining service constraints

Normal staff menus use [the Milestone 18 contract](backend/docs/restaurant-menus.md):
database-generated item UUIDs, ETB integer minor units, individual writes, availability,
versioned archival and durable creation keys. Multiple memberships require explicit
selection. Conflicts/uncertain outcomes preserve input and require deliberate read-only
review before another write. Normal student browsing/cart now use the public
Milestone 19 catalog; isolated demo browsing/cart stay separate.

The following constraints describe the retained **isolated legacy fixture adapter**,
not the new authenticated menu service:

- Add/edit forms validate required names and descriptions, non-negative birr
  prices with at most two decimal places, and optional HTTP(S) image URLs.
  Failed saves retain the draft. Submissions and dialog dismissal are disabled
  while saving; a request times out after 20 seconds.
- Menu dialogs use native modal dialogs for background inertness and keyboard
  focus containment, with initial focus, Escape dismissal when idle, and focus
  restoration. Removal first asks for confirmation and initially focuses the
  non-destructive action.
- Editing and removal use unique IDs, including string IDs, rather than names.
  Missing or ambiguous IDs remain visible but cannot be edited or removed;
  they require correction in the backend data. Same-name foods remain separate
  records. New numeric IDs use the highest existing non-negative numeric ID
  plus one, rather than the array length. IDs are still client-assigned and
  may be reused after deletions; server-generated IDs are a backend follow-up.
- Every mutation first fetches the latest `/item`, then PATCHes the existing
  `{ item: { ...existingItem, menu: { ...existingMenu, menuItems: [...] } } }`
  structure. Nested metadata is retained. The displayed menu changes only after
  a successful HTTP response. The service's PATCH response is not used as a
  new response contract; persistence across reloads has not been verified live.
- Whole-menu replacement cannot prevent concurrent users from overwriting
  changes between that GET and PATCH. Atomic per-item operations, version
  checking, server validation, ownership checks, and idempotent creation
  require backend support. No new endpoints are assumed here.
- A connection failure during PATCH leaves its outcome uncertain. The UI keeps
  the draft, explains that the change may have reached the service, and does
  not retry automatically. Check the current menu before retrying to avoid
  adding a duplicate.
- Automated API tests mock all requests. Browser add/edit/remove success,
  failure, and duplicate-submission checks use intercepted requests and isolated
  fixture state. Live verification is read-only; no test mutates the live menu.

## Order management and remaining service constraints

- The existing read contract is `GET /orders` returning `{ orders: [...] }`.
  Each record must have a unique string/integer `id`, an `items` array of food
  name strings, a finite non-negative numeric/numeric-string `totalPrice`, and
  a non-empty `status`. Invalid JSON, unexpected wrappers, malformed records,
  and ambiguous IDs produce a visible error rather than an empty list.
- Cards show only the supplied order ID, item names, total price in birr, and
  status. The current contract supplies no quantities, customer, payment, or
  delivery details. Unknown status strings remain visible with actions disabled.

| Current backend status | Available action | Request |
| --- | --- | --- |
| `Pending` | Accept order | `PATCH /orders/:id` with `{ "status": "Accepted" }` |
| `Pending` | Decline order, after confirmation | Same endpoint with `{ "status": "Declined" }` |
| `Accepted` | Mark ready | Same endpoint with `{ "status": "Done" }` |
| `Accepted` | Delete order, after confirmation | `DELETE /orders/:id` |
| `Declined` or `Done` | No further action | None |

- The existing **Order Ready → Done** mapping is retained. `Done` is displayed
  as **Ready**, referring to food preparation. It is not evidence of delivery
  completion. The backend's broader meaning of `Done` remains ambiguous and
  needs clarification before future fulfillment features.
- An order stays unchanged while its action is pending. Repeated actions on
  the same order are blocked; different orders can update independently.
  Destructive confirmations reuse the menu dialog's focus containment, initial
  safe action, Escape dismissal when idle, and focus restoration.
- A successful PATCH/DELETE response is followed by a fresh `GET /orders`.
  The card updates only when that read confirms the requested status or the
  deleted record's absence. No undocumented mutation response body is assumed.
  Verification reads are not mutation retries. Each request has a 20-second
  timeout; a write plus its verification may take up to about 40 seconds.
- If a write fails, the card and actions remain available with an error.
  Connection loss or failed/inconsistent verification leaves the outcome
  uncertain: the service may already have changed the record. Refresh orders
  before deciding whether to retry. Mutations are never retried automatically.
- Deletion removes the record from this list after confirmation. The service's
  permanent retention, audit history, and recovery behavior are unverified.
  Deletion is not an implemented cancellation, refund, or archive workflow.
- The frontend has no server-side version checks, action idempotency guarantee,
  or verified authorization boundaries. Concurrent merchants can change an
  order between reads. Read-back confirmation does not prove durability across
  backend restarts; live mutation persistence remains unverified.
- Order regression tests and browser action checks use isolated/intercepted
  requests for loading, empty, malformed, error/retry, success/failure, and
  duplicate-action cases. Live checks are GET-only and never mutate orders.

## Restaurant profile contract and limitations

Normal `/profile` uses [the new Milestone 17 API](backend/docs/restaurant-profiles.md):
flat versioned PATCH, canonical read/save envelope, current server ownership and
explicit restaurant selection. Conflicts/uncertain saves retain the draft and
require deliberate read/review before another write. The notes below describe
the retained **isolated legacy adapter**, not the normal-operation contract.

- Read-only inspection confirmed a flat `GET /restaurant` response with `id`,
  `name`, `email`, `location`, `openingHours`, and `cuisineType`. No image field
  is exposed; the profile uses derived initials rather than adding image fields.
  Missing values show `Not provided`; null/empty/id-only objects or HTTP 204
  show an unavailable state. Unexpected nested shapes and invalid field types
  are errors, not inferred restaurant data.
- The editor keeps the original five required fields, validates email syntax,
  and leaves opening hours and cuisine as free text. It snapshots the profile
  once; refresh is blocked while editing/saving, and late reads cannot replace
  the draft. Cancel explicitly discards edits. Failed saves retain them.
- The **write contract remains unverified**. Existing code sends
  `PATCH /restaurant` with `{ restaurant: { id, name, email, location,
  openingHours, cuisineType } }` (ID included when supplied by the read).
  This nested payload is retained. A flat GET does not establish a flat PATCH
  contract; the client never probes an alternative payload automatically.
- Save success requires a 2xx response followed by a fresh flat read matching
  all five trimmed fields and the original ID when present. A nested-only echo,
  unchanged/partial data, missing profile, or failed read-back is unconfirmed;
  the draft and previous displayed details remain. No mutation is retried
  automatically. Check the profile before deciding whether to retry an uncertain
  save. Each request times out after 20 seconds (up to about 40 for save/read-back).
- Simulated saves test both successful legacy-payload handling and the mismatch
  where only a nested object changes. They do not prove live write compatibility
  or persistence. Live checks are read-only. Backend documentation/source is
  needed to settle the payload contract; authorization, concurrent editing, and
  durability across restarts remain unverified.

## Connected signup/login and isolated tests

Milestone 16 connects the screens to the Milestone 15 local backend. Signup uses
name, email, password and campus; confirmation is validated but never sent. Phone
is removed to match the backend. Registration creates an unverified student and
does not sign in. Login/logout and validated server identity use HttpOnly sessions
and session-bound CSRF tokens through the dedicated same-origin /auth proxy.

See [setup, contracts, role/service readiness and verification](docs/frontend-auth.md).
Passwords/tokens/identity are never persisted in browser storage. Failed writes
are not automatically repeated; read-only identity reconciliation distinguishes
confirmed guests from unavailable services. Non-sensitive cart data survives auth.

The explicit /tests/fixtures/auth.html and roles.html harnesses remain isolated,
with no production URL/storage/environment role switch. Fixture success never
creates a real session or enables live operations. Real staff/admin roles never
mount legacy merchant components or the synthetic admin review service. Existing
historical milestone verification notes below describe their original isolated checks;
the Milestone 16 guide describes the current connected authentication behavior.

## Frontend reliability verification

- Build, lint, and isolated regression tests pass. Tests intercept fetch;
  the suite never creates accounts or changes the live service. New coverage
  checks API configuration, interrupted body downloads, and distinct HTTP,
  malformed, timeout, and valid empty responses across all three resources.
- Headless Edge checks cover all routes, including the unknown-route recovery
  screen, at 360, 390, 768, and 1440px. Direct loads, active links, skip-link/page
  focus, associated labels, keyboard navigation, dialog focus/Escape/restoration,
  long content, and horizontal overflow were checked. Vite override and invalid
  configuration cases were verified through actual browser requests.
- Intercepted browser requests cover loading, empty, network/HTTP/malformed
  failures, retry recovery, retained drafts/data, and duplicate menu submission.
  Confirmed menu writes clear an earlier loading error. Long menu prices wrap
  instead of widening cards and the editor.
- Local production preview serves direct routes and unknown-route recovery;
  the auth test entry is absent from built output. Production assets were checked
  for fixture markers and credential patterns. Frontend code is public; this
  check does not establish backend security or authorization.
- On 2026-11-13, GET-only browser checks could read and parse the default live
  menu, orders, and profile. All writes and authentication outcomes were isolated
  simulations. Live write compatibility, persistence, concurrency, and session
  behavior remain unverified. No deployment or real-device/screen-reader audit
  was performed; production hosting still needs an SPA fallback.

## Current student browsing/cart

Normal `/browse` and restaurant-detail routes use [public catalog endpoints](backend/docs/public-catalog.md).
Only approved restaurants with configured campus coverage appear; menus omit archived
foods and clearly label unavailable items. Campus selection stays in URLs. Public
responses contain business/menu fields only and do not require or touch sessions.
Loading, empty, unavailable, malformed and failed reads remain distinct; there is
no demo fallback after an API failure.

The cart uses `kiloeats.cart.v2` with `source: backend` and `schemaVersion: 2`.
Saved contents begin unvalidated and are rechecked against current approval,
coverage, item availability and integer ETB prices. Changes are explained; temporary
failures preserve stored items and mark totals as unvalidated snapshots. Old
`kiloeats.demoCart.v1` data stays separate until deliberately discarded; IDs are
never silently migrated. Only non-sensitive cart details are persisted. Real
checkout is disabled; backend carts cannot enter demo checkout/order services.
No delivery fee or order is created by browsing/adding food.

## Isolated student browsing demo and remaining decisions

The following describes the retained isolated harness, not normal production browsing:

- Start at `/browse`. No campus is assumed until selected. Supported URL IDs are
  `aau-4k` (AAU 4K), `aau-5k` (AAU 5K), `aau-6k` (AAU 6K), and
  `yared-music-school` (Yared Music School). Selection lives in `?campus=`, with
  normal history entries; refresh, back/forward, restaurant links, and return
  links preserve it. A direct restaurant URL without a campus asks you to choose.
- Example: `/restaurant/demo-acacia-kitchen?campus=aau-4k`. All five restaurants,
  food availability, descriptions, and ETB food prices are synthetic. Local
  licensed food photographs and SVGs are illustrative examples, not partner photos. No real partnerships,
  approval, live availability, deliveries, ratings, reviews, distances, or exact
  delivery fees are claimed. Missing/failed images use the existing fallback.
- `src/data/demoRestaurants.js` is the catalog. The small asynchronous read
  boundary in `src/utils/studentBrowsing.js` exposes `listRestaurants` and
  `getRestaurantMenu`, returns independent snapshots, and honours abort signals.
  It has no HTTP transport, writes, persistence, or dependency on the merchant
  API setting. Replace that boundary when a supported student backend exists;
  these client data shapes are not an asserted backend contract.
- Unsupported campuses, unknown restaurant IDs, unsupported campus/restaurant
  combinations, empty menus, and unavailable menus have separate recovery
  states. Unavailable foods stay visible and labeled and cannot be added to the
  demo cart. Live checkout, order submission, maps and geolocation remain
  unimplemented. Normal authentication is connected separately; the isolated checkout simulation is below.
- `tests/fixtures/browsing.html` is a separate development-only test entry for
  empty discovery, failed/deferred reads, explicit retries, and stale-result
  handling. Normal routes cannot enable its controls through query parameters
  or storage. Production excludes operational browser harnesses/services.
  Isolated browser regression checks use
  intercepted merchant GETs; no live writes or credentials are sent.
- Agreed future product rules: the four campuses above; manually approved
  restaurants with staff-managed menus; restaurant-managed delivery and cash on
  delivery in ETB; students may cancel before acceptance. Future statuses are
  Pending → Accepted → Ready → Delivered, with Declined and Cancelled separate.
  The legacy merchant endpoints and **Order Ready → Done** mapping are unchanged.
- Before operational checkout, define exact distance bands/fees (every fee must be
  strictly below 100 ETB), how distance is established without guessing, supported
  campus drop-off points and handoff/contact rules, and how/when a fee is quoted.
  Establish documented student read/order contracts, server approval/membership
  enforcement, and cancellation/acceptance race handling. No operational pricing
  formula or new order-state API is implemented here.

## Isolated demo cart

- Available sample foods can be added from a campus-specific menu. `/cart`
  shows the restaurant, campus, unit prices, positive whole-number quantities,
  line totals, and **food subtotal** in ETB. Quantities can be updated, individual
  items removed, and the cart cleared after confirmation. **Review demo checkout**
  opens `/checkout` with role/verification recovery. The cart's delivery is
  **not yet quoted**, not assumed free or included in a final payable total.
- One cart holds one restaurant and one campus. Adding from either a different
  restaurant or campus asks before replacing all items. Cancel/Escape preserves
  the original cart; confirmation rechecks the selected food and adds it once.
  Browsing another campus alone never changes the cart. Clearing returns focus
  to the cart heading when its original button is removed.
- `src/utils/cart.js` owns validation, minor-unit arithmetic, restoration, and
  the reducer. `src/context/CartProvider.jsx` supplies a small React context.
  Values use integer minor units (100 per ETB), safe integer quantities/totals,
  and prices with at most two decimal places. Invalid/overflowing values are
  rejected; current item IDs, names, prices, and availability come from the demo
  catalog, not caller-provided item metadata.
- Only the versioned, non-sensitive cart is saved under
  `kiloeats.demoCart.v1`: restaurant/campus/item IDs, quantities, last-known food
  names, and unit prices in minor units. No credentials, session data, delivery
  addresses, or other storage keys are read or written. On refresh, records are
  checked against the catalog; malformed/duplicate/missing/unavailable entries
  are removed with visible notices, and repricing shows the old/new unit price
  before the recalculated subtotal is used. Saved metadata never overrides the
  catalog. Sanitized results are saved back when storage permits.
- If storage cannot be read, this tab uses an in-memory cart and avoids
  overwriting unreadable saved data. Save/clear failures retain the usable
  in-memory state and warn that refresh may restore an older cart. Storage
  persistence is best-effort and carts are not synchronized between open tabs.
  Browser harnesses use separate in-memory adapters, not the normal cart key.
- Tests and browser checks use only the local demo catalog, seeded non-sensitive
  cart data, isolated storage failures, and intercepted merchant GETs. Cart
  operations send no API requests. Headless Edge journey, keyboard/focus, and
  replacement/cancel checks passed at 360, 390, 768, and 1440px in development
  and production preview. Development checks also verified refresh, restoration
  notices, and storage failures. These isolated checks do not establish current
  backend prices or live order creation. Operational checkout still
  needs agreed distance bands/fees below 100 ETB, campus drop-offs/handoff,
  fee quotation timing, and supported student authentication/order contracts.

## Identity, route access, and proposed student verification

`IdentityProvider` now loads the documented `/auth/me` response using strict
server identity parsing. Loading, confirmed guest, student, staff, admin and
unavailable states remain distinct. Successful login uses server-derived role
destinations and safe internal return paths. URL parameters, local-storage roles
and signup values cannot create a session or enable operational services.
The following matrix distinguishes real role permission from service readiness;
isolated test providers retain their fully intercepted demo behavior.

| Routes | Guest | Student (any verification state) | Assigned restaurant staff | Admin |
| --- | --- | --- | --- | --- |
| `/browse`, `/restaurant/:id`, `/cart`, `/login`, `/signup` | Public | Public | Public | Public |
| `/account` | Login required | Allowed | Denied | Denied |
| `/checkout` | Login required, cart preserved | Unverified: guidance; verified: configured backend quote review and durable submission/receipt | Denied | Denied |
| `/checkout/recovery`, `/checkout/receipt/:reference` | Login required | Owned backend results; verification not required for existing receipts | Denied | Denied |
| `/student/orders`, `/student/orders/:orderReference` | Login required | Owned persistent history/receipts and Pending-only cancellation, any verification state | Denied | Denied |
| `/profile` | Login required | Denied | New backend profile; approved membership/restaurant required | Denied |
| `/`, `/edit-menu` | Login required | Denied | Backend menu; explicit restaurant selection and current ownership | Denied |
| `/orders` | Login required | Denied | Owned backend list/details, versioned lifecycle and append-only history; no legacy requests | Denied |
| `/admin?section=restaurants` | Login required | Denied | Denied | Backend restaurant review, assignment/revocation and durable audit |
| `/admin` or `?section=students` | Login required | Denied | Denied | Persistent student requests/review history; approval disabled by default |

Loading/unknown/failed identity never opens protected components. Public
browsing/cart remain usable. Staff memberships are server-derived; zero or multiple
approved memberships never invent a workspace. **Frontend gates are not backend security.**
The legacy merchant API remains global/unscoped and unchanged; an assignment
label and hidden navigation do not enforce ownership or protect raw endpoints.
Real sessions cannot mount those legacy components or call that service.

The student account page shows Not submitted, Pending, Verified, and Rejected,
including recorded history, rejection reasons and versioned resubmission requests. Only
verified student identity may submit a reviewed, valid backend quote. The isolated
checkout simulation remains separate and never accepts backend IDs. University-email verification and manual
student-ID review are **proposals**: no approved domains, enrollment guarantee,
review timeframe, upload endpoint, or email ownership flow is invented. Email
control alone does not establish current enrollment. Requests and review history are
backend-backed; approval is disabled by default. No file input or real evidence
collection/storage exists. Explicit local-only manual review requires an outside
enrollment check attestation and a non-sensitive note; production refuses that local policy.

With Vite running, `/tests/fixtures/roles.html` demonstrates all identities,
verification states, failed/loading identity, and synthetic submission and
resubmission. It mounts the same application routes. Its fetch implementation
is installed before merchant components mount and resolves known merchant reads
and writes entirely in memory, rejecting every other fetch without a network
fallback. All records and submissions are synthetic. There is no normal-route
query/environment/storage switch for these roles. This entry, network mock,
and role controls are excluded from production. Existing browser harnesses use
guest identity and their own in-memory cart storage.

Headless Edge checks covered guest/student/staff/admin navigation, direct URL
gates, all verification states, failed and duplicate synthetic submissions,
keyboard focus, and overflow at 360, 390, 768, and 1440px. Guest gates were also
checked in production preview. Denied visits made zero merchant requests;
authorized fixture writes stayed in memory. No real credentials or IDs were
sent. Physical-device and screen-reader audits remain unperformed.

Backend work still required: a documented session contract/lifecycle; server-
enforced roles, staff provisioning and restaurant ownership on every request;
student enrollment eligibility/expiry and re-verification rules; approved email
policy; accepted ID/evidence types; authorized reviewers, rejection/resubmission
and appeal rules; private evidence upload/storage/access; and retention/deletion
policy. No real IDs, credentials, or live writes are used to demonstrate these
screens. The synthetic admin review workflow below does not settle these policies.

## Backend admin restaurant access

Open `/admin?section=restaurants` with an explicitly provisioned active admin.
The [Milestone 20 contract](backend/docs/admin-restaurant-access.md) documents
pending-only decisions, useful rejection reasons, separate existing-staff assignment
and revocation, per-target versions and atomic append-only audit. Related admins
cannot review/manage their own restaurant. There is no public application or role
promotion, and no evidence collection. Student request review is documented separately. Conflicts and uncertain
outcomes retain inputs and require deliberate read-only record/audit recovery.

Apply migration 006 using `npm.cmd --prefix backend run db:migrate`. Existing
records/history and the hidden-password local provisioning command are preserved.
Approval affects public visibility where coverage exists; membership revocation
blocks subsequent profile/menu requests. No ordering or delivery is enabled.

## Isolated admin review workflow

- With Vite running, open `/tests/fixtures/roles.html`, choose **Admin**, and
  navigate to `/admin`. Student verification and Restaurant access are separate
  sections. Guests, students, staff, and loading/unknown identities never mount
  the review data component or call its adapter. These frontend gates do not
  secure a future backend.
- `src/components/admin/AdminReviewDashboard.jsx` uses the asynchronous
  `loadAdminReviews`/`decideAdminReview` boundary in `src/utils/adminReview.js`.
  Only the isolated harness injects `tests/fixtures/admin-review-service.js`.
  Its synthetic people, restaurant applications, memberships, and text evidence
  stay in memory and reset on reload. There are no document images, uploads,
  network requests, browser evidence storage, or changes to real roles.
- Pending student attempts can be approved or rejected. Rejection requires an
  explanatory reason (at least 10 characters as UI guidance, not an enrollment
  policy). Each decision records the synthetic reviewer and time. The harness's
  applicant-resubmission control creates a new attempt after rejection; previous
  attempts and decision records remain read-only. This test-only control does
  not authorize an admin to submit evidence on a real student's behalf.
- Restaurant approval and staff membership are independent. Approving a
  restaurant never assigns staff. A membership approval explicitly selects its
  requested, approved restaurant and records that staff/restaurant assignment.
  A reviewer cannot approve or reject their own submission/access request.
  No decision grants a live session or modifies the merchant API.
- Harness controls demonstrate deferred/empty/failed reads, failed decisions,
  and a competing reviewer. Pending submissions are locked against duplicates;
  version/status conflicts require refresh. Errors keep review input and prior
  data, and no mutation is retried automatically. Decision times and history are
  synthetic browser-memory records, not a durable or trusted audit trail.
- The normal app has no active review adapter and remains guest-only. The
  dashboard, admin controls, synthetic evidence, and role harness are excluded
  from production output. No URL, local-storage role, or environment switch can
  activate them in normal operation. A supported backend/session adapter and
  deliberate integration are required before real admin review is possible.
- Regression and headless Edge checks cover both sections at 360, 390, 768,
  and 1440px: denials with zero admin requests, validation, separate decisions,
  retained input, retry, stale/duplicate actions, resubmission history, keyboard
  focus containment/restoration, and overflow. All writes are synthetic and
  remain in memory. Real-device and screen-reader audits remain unperformed.

Before live review, define enrollment eligibility and re-verification/expiry,
approved email policy (ownership alone is insufficient), acceptable evidence,
reviewer provisioning and conflicts, rejection/resubmission/appeal rules, and
evidence retention/deletion. No values or approved domains are assumed here.
The backend must supply sessions, server-enforced admin/staff roles and
restaurant ownership, private evidence access/storage, durable attempts and
audit history, trusted timestamps, atomic version checks, and safe handling of
duplicate or uncertain writes. There is no backend implementation in this milestone.

## Visual system

- Shared tokens in `src/index.css` follow the supplied visual reference: pale
  blue-white, vivid orange shapes/outlines, dark brown text and footer, peach
  supporting surfaces and rounded actions. The locally bundled Shrikhand display
  font approximates the reference's heavy slanted lettering, with Arial body/form
  text. Its SIL Open Font License is shipped in `public/fonts/Shrikhand-OFL.txt`.
  No runtime font service or additional npm dependency is used.
- `src/App.css` provides a light horizontal navigation shell and visible,
  wrapping navigation on smaller screens. Role visibility, routes,
  action labels, native dialog focus handling, and reduced-motion support are
  retained. Browsing/menu, cart, identity, and isolated admin styles use the same
  tokens. No decorative search or dashboard controls are introduced. The cart's
  checkout action leads to the implemented verified-student gate.
- Discovery uses the reference's asymmetry, organic orange background, double
  circular food frame and outlined capsules. Existing campus controls and demo
  information remain available; no unsupported promotional sections were added.
  The reference-width comparison and remaining differences are documented in
  [reference comparison notes](docs/reference-comparison.md).
- Three dish-matched Commons photographs show beyainatu, shiro on injera, and regional
  injera-based fit-fit/firfir. They are 900px-wide JPEGs of approximately 101–166KB.
  `src/components/demoFoodPhotos.js` maps only explicit demo IDs to matching
  dishes; catalog records and persisted carts are unchanged. Supplied non-demo
  images take priority; unmatched dishes retain their image or intentional
  fallback. No tibs/doro wat products or other menu entries were added.
  See [sources, authors, licenses and modifications](docs/food-imagery.md).
  Footer/demo links expose the shipped photo credits. Unused generated candidates
  are not imported or shipped in the application or production output.
  A fourth, public-domain Ethiopian platter photograph by Tensu.12 is used only
  in discovery's left-hand orange food feature (900 × 601, about 218KB). It does
  not add or substitute a menu item. The browsing page's reference icon band is
  presentational, not a set of category filters.
- Headless browser checks cover the main experiences at 360, 390, 768, and
  1440px, including keyboard navigation, dialog focus/restoration, text contrast,
  long content, overflow, and simulated feedback states. Review/auth/merchant
  actions use isolated services only. Production fixture exclusions and existing
  backend limitations remain unchanged. Physical-device and screen-reader audits
  have not been performed.

## Verified-student demo checkout (Milestone 12)

This section describes only the isolated simulation. Current backend submission
and durable receipts are documented in Milestone 23 below.

- From a populated cart, choose **Review demo checkout**. Guests get a safe
  `/login?returnTo=%2Fcheckout` recovery link without losing the cart; unverified
  students get account/verification guidance; staff/admin are denied. Denied
  identities never mount checkout data components or call the service. These
  are frontend gates, not backend authorization. Normal operation stays guest-only.
- For the simulation, run Vite, open `/tests/fixtures/roles.html`, select
  **verified**, add sample food, then open the cart and checkout. Use fictional
  names, phone numbers (for example `000 000 0000`) and instructions only. Select
  a **Fictional … handoff** location, request a demo quote, review the final
  amounts, check the review box, then submit. No real addresses or documents
  are collected. The receipt explicitly says no restaurant received the order.
- `src/utils/checkout.js` defines asynchronous drop-off, quote, current-catalog,
  submission and operation-lookup boundaries; these are adapter shapes, not
  invented HTTP endpoints. Normal `CHECKOUT_SERVICE` is unavailable. Only the
  isolated role harness imports `tests/fixtures/checkout-service.js`. Its two
  handoff examples per campus and 42.50/65.00 ETB fees are synthetic test values,
  not operational distance bands, prices, distances or delivery estimates.
  All simulated writes stay in memory; no merchant endpoint is used.
- Totals reuse integer minor units. Quotes must match the student, item IDs,
  quantities, prices and selected drop-off, be unexpired, and have a fee from
  0 through 99.99 ETB. A changed cart/destination invalidates its quote; a new
  quote/amount requires renewed review. A current catalog check runs before
  submission, with another check at recording in the fixture. Changed prices
  or availability stop ordering and visibly update the cart for renewed review.
- Recipient name, phone, handoff instructions, operations and receipts live only
  in React/service memory, never browser storage or request logs. UI validation
  requires a name, a supported drop-off and 7–15 phone digits, allowing common
  formatting; demo limits are 120 name and 500 instruction characters. These
  UI constraints do not establish a future backend/contact policy. Only the
  existing non-sensitive cart is persisted by normal operation.
- A synchronous pending lock prevents duplicates. An unchanged, explicitly
  retried confirmed rejection retains its operation ID. Uncertain/malformed
  post-write outcomes reserve the operation and expose **Check demo order
  outcome**, a read-only lookup; writes are never automatically repeated.
  Not-found/failed lookup is not presented as proof of failure. In-memory
  idempotency prevents a repeated operation ID from creating another order.
  Navigation/cart clearing does not remove recovery for a reserved operation.
- A matching receipt is required before claiming success. Only the submitted
  cart snapshot **and revision** are cleared; newer cart changes survive.
  Page refresh resets identities, delivery drafts, quotes, demo orders and
  receipts. Milestone 13 adds in-tab history, status viewing and Pending-only
  cancellation; there is no durable recovery or merchant integration.
  Restaurant delivery and cash on delivery in ETB are the agreed
  future model, not an operating service or payment collection in this demo.
- Fixture controls and the checkout service/evidence are absent from production.
  Role parameters, local-storage edits and Vite configuration cannot enable a
  demo checkout. Normal authentication, verification requests and backend submission
  use separate services; fixture controls cannot enable them.

Before live ordering, define approved drop-offs and handoff/contact rules,
operational distance bands and fee quotation/expiry policy (fees strictly below
100 ETB), server sessions and enrollment verification, restaurant approval and
ownership checks, server-priced catalog/version checks, durable idempotency and
order/outcome lookup, privacy/retention rules, cash reconciliation, and atomic
acceptance/cancellation behavior. No backend or delivery-pricing formula is added.

## Student demo orders (Milestone 13)

- After a confirmed synthetic checkout, choose **View order progress & receipt**
  or **View all demo orders**. Student navigation also includes **My demo orders**.
  History and detail use the **same** `createDemoCheckoutService` instance and
  collection as checkout, not a disconnected order seed. The original checkout
  operation/quote/idempotency and version-aware cart-clearing safeguards remain.
  Its confirmation receipt describes the original submission; the order-detail
  page supplies later status and cancellation outcomes.
- History is scoped to the current synthetic student. Reads, cancellation and
  cancellation-result lookup also enforce that ownership inside the isolated
  service. Another student's reference behaves like a missing order, without
  exposing its receipt. Guests, staff, admins and unknown/loading identities do
  not mount order components or invoke this service. Existing student orders
  remain readable/cancellable by their owner regardless of current verification;
  **new checkout still requires verified status**. Normal operation stays
  guest-only with live order history unavailable. Frontend/in-memory checks are
  demonstrations, not real authorization or backend security.
- At submission the service records restaurant, campus, food names/images,
  quantities and unit prices, integer-minor-unit totals, cash-on-delivery method,
  reference and timestamp as snapshots. Later menu changes do not rewrite old
  receipts. Optional unrecorded information is labeled missing rather than
  invented. Recorded and last-successful-update times use Addis Ababa time.
- The student lifecycle is **Pending → Accepted → Ready → Delivered**. Ready
  means food is prepared, **not delivered**. Declined and Cancelled are separate
  terminal outcomes. There is no map, invented ETA, automatic progress, courier
  assignment, payment processing or merchant integration. The legacy merchant
  API and **Order Ready → Done** mapping are unchanged.
- Order-page **Refresh** and **Retry** perform reads only. Initial loading,
  empty, missing, malformed and failed reads are distinct. Failed refreshes
  preserve the last validated receipt/list and update timestamp; stale or
  cross-identity responses cannot replace current data. A full browser refresh
  resets the harness/service and all orders, personal details and cancellation
  records. Nothing is written to local storage or delivery-detail URL fields.
- Only Pending orders offer cancellation. The existing accessible dialog asks
  for confirmation; duplicate clicks share one operation. The service compares
  status/version atomically, so acceptance and cancellation cannot both win.
  Confirmed rejection keeps the order; a stale result shows the known current
  status. An uncertain or malformed mutation response reserves its operation
  across route navigation and offers **Check cancellation result**, a read-only
  lookup. Not-found/failed lookup is not proof of failure. No mutation is retried
  automatically; a confirmed failure can be retried only by explicit review.
- In `/tests/fixtures/roles.html`, choose **verified** and complete checkout.
  Use **Order to simulate** with the recorded reference, then explicitly
  simulate Accepted, Ready, Delivered or Declined and refresh the order view.
  **Create lifecycle examples** submits six same-student lifecycle cases and
  one other-student example through the same checkout service. Choose
  **other-student** to check ownership. Order-read, cancellation and lookup
  fixture selectors demonstrate loading, empty/error, stale acceptance and
  uncertain outcomes; **Release deferred order work** releases controlled waits.
  These privileged simulation controls are outside application pages and absent
  from production, along with all operational fixture services and evidence.
- The existing one-checkout-operation-per-tab session remains; the lifecycle
  examples are test controls, not a second checkout or production data source.
  Refresh resets the entire demonstration rather than recovering durable orders.

Before real student orders, the backend must provide authenticated sessions,
server-enforced student ownership/restaurant access, authoritative lifecycle
transitions and trusted timestamps, durable receipt snapshots and private
delivery-data storage/retention, atomic versioned acceptance/cancellation,
durable idempotency and scoped outcome lookup. Delivery fees/drop-offs and
verification policies remain undecided; this milestone supplies no backend.

## Persistent order submission (Milestone 23)

Verified students can submit a reviewed, unexpired backend quote once at `/checkout`.
The restaurant delivers and collects cash on delivery; submission does not collect
payment. The server revalidates eligibility, approval, coverage, catalog and fee
versions transactionally. Identical operation keys return the same receipt and
one quote creates at most one order. Refresh/restart preserves owned receipts.

Personal input stays in memory until submitted and is then saved only in the
private order. Owner-scoped sessionStorage holds only opaque recovery IDs, never
recipient/contact/instructions. Uncertain writes require read-only recovery, not
automatic retries. Confirmed success clears only the submitted cart version; newer
cart changes are preserved. Student history and Pending-only cancellation are connected in Milestone 25; restaurant processing is connected in Milestone 24. Separate synthetic checkout/history remain isolated. See the
[contract](backend/docs/student-order-submission.md) for recovery limitations,
retention decisions and commands. No operational destinations/fees or production
verification policy are enabled.

## Persistent restaurant processing (Milestone 24)

At `/orders`, authorized staff select an assigned restaurant, browse bounded pages,
open private fulfillment details and manually refresh. Pending orders may be
accepted or declined with a reason; Accepted becomes Ready (prepared), and Ready
becomes Delivered only after explicit handoff confirmation. Delivered never
records cash collection. Versions and append-only history protect concurrent
decisions, while immutable item/price/destination snapshots preserve receipts.
Failed reads retain data; failed actions retain input; uncertain outcomes use only
deliberate read-only reconciliation. Student history and Pending-only cancellation
are connected in Milestone 25. Apply migration 010; see the [contract](backend/docs/restaurant-orders.md)
and its disposable PostgreSQL/browser commands. No operational policy changes
or new dependencies are introduced.

## Persistent student history (Milestone 25)

Students can open `/student/orders`, page through their own persistent receipts,
and manually refresh progress. Checkout confirmation links directly to the order
and history. Ready means prepared; Delivered does not record cash collection.
Declined and Cancelled are separate terminal outcomes. Active students who lose
verification may still read existing orders and cancel Pending orders.

Cancellation uses current CSRF, ownership, version checks and atomic history,
coordinated with merchant acceptance/decline so only one decision wins. Failures
retain data and uncertain results use deliberate read-only reconciliation, never
automatic mutation retries. Recovery is in memory; contact/delivery information
is never stored in browser storage or URLs. No demo fallback or Render requests
are used normally. Apply migration 011 and see the [contract](backend/docs/student-history.md)
for exact endpoints, setup, recovery limitations and synthetic test commands.
No notifications, maps, ETAs, payments, refunds, uploads or deployment are added.
