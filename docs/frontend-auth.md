# Frontend authentication integration (Milestone 16)

Signup, login, logout and session identity now use the Milestone 15 backend.
Browsing/cart now use the [public PostgreSQL catalog](../backend/docs/public-catalog.md);
student history, cancellation and merchant
incoming-order management do not have live services. Verified students can review
[configured delivery quotations](../backend/docs/delivery-quotes.md) without placing an order. Student requests and admin review
use the [Milestone 21 verification service](../backend/docs/student-verification.md),
with approval disabled by default and no evidence collection. Milestone 20
connects [restaurant review and staff assignment/revocation](../backend/docs/admin-restaurant-access.md).
Milestones 17 and 18
connect [staff profiles](../backend/docs/restaurant-profiles.md) and
[individual menu items](../backend/docs/restaurant-menus.md). A real role never enables
the unauthenticated legacy merchant API or any synthetic operational adapter.

## Exact local setup (PowerShell)

Prepare the dedicated local PostgreSQL role/database following
[backend setup](../backend/README.md). Do not use a remote or existing unrelated
database. From the repository root:

```powershell
npm.cmd ci
npm.cmd --prefix backend ci
if (-not (Test-Path -LiteralPath backend/.env)) {
  Copy-Item backend/.env.example backend/.env
}
# Edit backend/.env locally: replace DATABASE_URL placeholders with the dedicated
# LOCAL database credentials. Include these explicit development settings:
# TRUSTED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:3001
# SESSION_COOKIE_SECURE=false
# SESSION_IDLE_SECONDS=1800
# SESSION_ABSOLUTE_SECONDS=28800

npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
```

In another terminal, from the repository root:

```powershell
npm.cmd run dev
```

Open **http://127.0.0.1:5173**. Vite uses a strict port instead of silently moving
to an origin absent from the trusted-origin list. Keep the same hostname across
navigation because localhost and 127.0.0.1 have different cookies.

The browser requests only relative `/auth/*`, with `credentials: same-origin`.
Vite proxies `/auth` and `/api` to **http://127.0.0.1:3001**, preserving the browser Origin.
If the backend port differs, set the **server-only** `AUTH_PROXY_TARGET` in root
`.env.local` to its local origin and restart Vite. Only loopback targets without
credentials or paths are accepted. It is independent of public
`VITE_API_BASE_URL`, which still describes the inactive legacy merchant adapter.
No database URL, password or session configuration belongs in `VITE_*` variables.

Production requires an explicitly configured same-origin HTTPS reverse proxy for
`/auth` and `/api`, a matching trusted origin and Secure cookies. Vite's development proxy
is not shipped. `npm run preview` has no authentication proxy; SPA fallback HTML
is correctly shown as identity unavailable, not a guest confirmation. Production
HTTPS/browser-cookie and reverse-proxy behavior have **not been verified** here.

## Behavior and contracts

- Signup sends exactly `{ name, email, password, campusId }`. Confirmation and
  arbitrary authorization fields are excluded; the unsupported phone field is
  removed. Validation matches the backend: name 1–120 Unicode characters,
  email with basic dotted-domain syntax up to 254 input characters, supported
  campus, matching passwords of 15–128 Unicode characters / at most 512 UTF-8
  bytes, no complexity mix. Login allows existing nonempty passwords within
  those upper limits. There are no approved university-domain assumptions.
- A confirmed 201 registration does **not** sign in. The page explains that the
  account is created, verification is not submitted, and login is the next step.
- Every explicit auth mutation first reads `/auth/csrf`, then sends its current
  session-bound token in `X-CSRF-Token`. Login accepts only a validated identity
  and rotated token; logout requires the documented 204 before claiming success.
  Tokens stay in module memory, cookies stay HttpOnly, passwords stay in the
  current request only. No credentials/identity/evidence enter browser storage
  or return URLs. Password fields clear on submission and principal changes,
  without erasing newly typed input during an unchanged guest recheck.
- Failed/malformed/lost mutation responses never repeat a write. The provider
  performs a **read-only** identity reconciliation; the UI preserves non-sensitive
  input, explains uncertain outcomes and offers Check current session. An explicit
  new attempt must re-enter passwords and obtain a fresh CSRF token. Both form
  and client locks prevent concurrent duplicate writes.
- Identity is loaded from `/auth/me` on startup, route changes, focus/visibility,
  and user activity after 30 seconds since the last check. There is no idle
  polling that would keep an inactive session alive. Another tab's auth changes
  broadcast only a change notification, not identity/tokens; focus works as fallback.
  Refresh account and Retry identity check are reads. Expired/revoked sessions
  become confirmed guests only after a valid guest response. Network, HTTP,
  timeout, HTML fallback and malformed JSON/identity remain unavailable failures.
- Strict identity parsing validates active account, known role, UUIDs, campus,
  verification and restaurant memberships. Unknown response fields cannot enable
  fixtures or services. Zero/multiple staff memberships do not invent an assigned
  restaurant. Roles, verification, membership lists and destinations are server-derived.
- Protected components unmount during identity checks/failures. Changes of
  principal/role/verification/membership discard component caches, checkout
  session/draft and cancellation clients. Public cart state/persistence stays
  outside this reset. Late reads are aborted/ignored so they cannot restore old
  identities. Safe return links allow only known internal routes and limited
  non-sensitive campus/item parameters; wrong-role destinations use a role fallback.

| Area | Real session behavior | Isolated harness |
| --- | --- | --- |
| Browse/menu/cart | Public PostgreSQL catalog, approved campus coverage and source/versioned cart; verified-student quote/submission entry with private receipts | Separate demo catalog and demo cart only |
| `/account` | Students only; persistent own requests/history, rejection and resubmission; deliberate identity refresh | Synthetic verification states/submission |
| `/checkout` | Guests log in; unverified students get guidance; verified students review configured backend destinations/quotes and submit once for a private receipt; other roles denied | Verified synthetic checkout only, separate IDs/service |
| `/checkout/recovery`, `/checkout/receipt/:reference` | Active students reconcile/read owned backend results, including after verification revocation; other roles denied | Backend services are never called |
| `/student/orders`, `/student/orders/*` | Active students: paginated owned history/receipts and Pending-only cancellation, including after verification loss | Separate owned in-memory demo orders |
| `/profile` | Authorized staff use the new backend; multiple memberships require explicit selection | Intercepted legacy profile fixture |
| `/`, `/edit-menu` | Authorized staff manage individual backend items; explicit selection, versions and creation recovery | Intercepted legacy whole-menu fixtures |
| `/orders` | Approved assigned staff: paginated backend orders and versioned explicit status processing | Fully intercepted legacy merchant fixtures only |
| `/admin?section=restaurants` | Current admins review existing restaurant records and explicitly assign/revoke staff; versioned durable audit | Separate in-memory synthetic restaurant/access reviews |
| `/admin`, `/admin?section=students` | Persistent admin review; approval disabled unless explicit local-only policy and external attestation | In-memory synthetic student review service |

Frontend gates do not secure existing raw legacy endpoints. The new backend's
server checks enforce transactional ownership for profiles and menus. Public
catalog reads expose approved covered businesses only. Other business endpoints
remain unavailable. No Render requests
are needed or sent by real sessions. No real verification upload,
email verification, enrollment guarantee or payment processing is introduced.

## Isolated verification

```powershell
# Repository root:
npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd --prefix backend test
git diff --check
```

Client tests inject fetch and check CSRF rotation, strict identity parsing,
expiry/guest versus failures, uncertain/duplicate writes, return links and service
readiness. Backend tests use fresh disposable PostgreSQL clusters.

The optional full-stack browser command consumes an **already installed local**
Playwright tool and Microsoft Edge, without adding production dependencies:

```powershell
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
# If PostgreSQL tools are not on PATH:
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
npm.cmd --prefix backend run test:frontend
```

The placeholder tool path must be replaced. This runner creates a private marked
PostgreSQL cluster, migrates it, provisions explicitly synthetic staff/admin,
starts the real API and Vite proxy, and blocks external browser requests. It
checks registration/login/account/refresh/logout/cart retention at 360, 390, 768,
1440px, invalid login, database-forced expiry/revocation, actual API outage/recovery,
CSRF rejection, intercepted malformed identity, verified-service unavailability,
and staff/admin direct routes. Screenshots and a sanitized report go to a printed
temporary directory; all owned browsers/servers/database processes are closed.
No real personal data or credentials are used. The runner is not in application
imports or production output. Existing `/tests/fixtures/*.html` remain explicit
in-memory harnesses with no normal-route/production role switch.

Remaining limits: no production HTTPS/cookie/proxy validation, no physical-device
or screen-reader audit, per-process rate limits need production/NAT review, and
live incoming orders and private evidence services require separately authorized backend work.

## Milestone 23 readiness

Backend verified-student quote submission and owned receipts are now enabled,
using migration 009 and the existing same-origin session/CSRF client arrangement.
See [submission contract](../backend/docs/student-order-submission.md).
Current active verified students may submit backend quotes; active students may
read their owned receipt and reconcile an operation after verification changes.
Guests and non-student roles are denied. Student history and Pending-only cancellation are connected in Milestone 25; restaurant processing is connected in Milestone 24. Demo orders never accept backend IDs.
No production approval policy or operational delivery configuration is enabled.

## Milestone 24 readiness

Real authorized staff can now use `/orders` with explicit restaurant selection,
bounded pagination, private fulfillment snapshots and Pending -> Accepted -> Ready
-> Delivered or Pending -> Declined. Decline needs a reason; delivery needs an
explicit handoff confirmation and never records payment. All writes use current
permissions, CSRF and version checks with atomic append-only status history.
Student receipt reads reflect current status while preserving original snapshots.
Student history/cancellation are connected in Milestone 25; payment controls remain unavailable. Apply
migration 010. See [restaurant order contract](../backend/docs/restaurant-orders.md).

## Milestone 25 readiness

Active students now have paginated owned history and current detail/receipt reads,
plus CSRF-protected, versioned Pending-only cancellation. Verification loss does
not revoke access to existing orders/cancellation. Cancelled is distinct from
Declined; Ready remains prepared and Delivered never records payment collection.
Cancellation and merchant acceptance/decline share the order lock, so only one
competing transition commits. Apply migration 011. See the [student history contract](../backend/docs/student-history.md).
No operational policy changes, payment controls or deployment are introduced.
