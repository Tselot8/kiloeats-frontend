# Restaurant profile API (Milestone 17)

This replaces the legacy profile adapter **only for normal authenticated staff**.
It uses the new local backend/PostgreSQL; no Render request, menu/order endpoint,
approval workflow, campus change, upload or server-side image download is added.
The existing initials avatar stays; only the five existing business fields are editable.

## Endpoints and exact representation

`GET /api/restaurants/:restaurantId/profile` and
`PATCH /api/restaurants/:restaurantId/profile` use this same successful 200 envelope:

```json
{
  "profile": {
    "id": "<restaurant UUID>",
    "version": 1,
    "name": "<existing restaurant name>",
    "email": "",
    "location": "",
    "openingHours": "",
    "cuisineType": ""
  }
}
```

Missing nullable business fields are empty strings, shown as **Not provided**;
they are not filled with invented information. There is no nullable successful
profile, legacy flat/nested alternative, private account data or approval state
in this DTO. A restaurant must already exist and be approved.

PATCH accepts **one flat object**, containing all five required fields and the
version obtained by the last deliberate read:

```json
{
  "version": 1,
  "name": "Synthetic Campus Kitchen",
  "email": "kitchen@example.test",
  "location": "Synthetic campus entrance",
  "openingHours": "Mon–Fri 09:00–17:00",
  "cuisineType": "Ethiopian"
}
```

These are illustrative synthetic details, not operational business information.
All values must be strings, nonblank after trimming, without control characters.
Limits are Unicode character counts: name 120, email 254, location 300, opening
hours 200, cuisine type 120. Email uses basic dotted-domain syntax; hours/location/
cuisine remain plain text without an invented scheduling or address format.
Leading/trailing whitespace is removed before saving. The new form and backend
share `shared/restaurantProfile.js` validation. The isolated legacy form retains
its earlier contract, so this integration does not silently change that service.

Any other key is rejected, including nested `restaurant`, IDs, ownership, staff,
approval, campus coverage, roles and image URLs. `version` is an expected version,
not permission to set the stored value. It must be an integer from 1 through
2147483646. No uploads or URL fetches are performed.

## Authentication, CSRF and transaction guarantees

- Both methods require a valid PostgreSQL session, active restaurant-staff role,
  approved membership for the **requested** restaurant and approved restaurant.
  Guests get 401; students/admins, unassigned staff and other restaurants get 403.
  There is no admin editing bypass. Unknown/unowned IDs are denied without
  exposing a profile or confirming another restaurant's details.
- Same-origin cookies and trusted Origin rules follow the
  [authentication contract](authentication.md). Before each explicit PATCH the
  client reads `/auth/csrf` and sends the current token in `X-CSRF-Token`.
  All mutations require the exact trusted Origin; no wildcard credentialed CORS.
  `/api` preflight allows GET/PATCH and Content-Type/X-CSRF-Token only; auth
  preflight remains GET/POST. Body limit remains 8 KiB.
- Initial access helpers are followed by a fresh transaction check of user,
  session/expiry/CSRF, restaurant and membership. Row locks are acquired in that
  order, matching account revocation/provisioning. Membership revocation or
  approval changes cannot silently authorize a write based on stale client data.
- Updates compare the expected profile version and return 409 `PROFILE_CONFLICT`
  on a stale version, without overwriting fields. Database errors roll back both
  data and version. Successful responses return the saved canonical row, not a
  guessed client merge. There is no automatic mutation retry.

Other errors use the existing safe `{ error: { code, message } }` envelope:
400 `INVALID_PROFILE`, 401 `LOGIN_REQUIRED`, 403 `ACCESS_DENIED` / origin / CSRF
rejection, 415 for non-JSON, 413 for oversized JSON, generic 500 on unexpected
failure. Responses/logs never echo arbitrary request bodies or SQL errors.
The frontend treats lost/invalid post-write responses or 5xx as uncertain; a
server commit may have happened even when the client did not receive its receipt.

`004_restaurant_profiles.sql` adds nullable contact/service fields and positive
`profile_version` to existing restaurants, preserving names, IDs, approval and
relationships. A trigger increments the version on any update of the five
business columns, including direct local fixture edits, so other writers cannot
silently bypass versioning. Migrations 001–003 are unchanged.

## Profile UI and review/recovery

`/profile` is now live for authorized staff. Multiple approved memberships show
an explicit **Restaurant** selector with no default first restaurant. Exactly
one may open directly. Selection is in memory; a full page refresh asks again
when multiple restaurants exist. No approved membership gives a clear empty
state and sends no profile request. Restaurant selection is disabled while editing.

The existing visual layout, labels, avatar and dialog behavior are reused.
Canonical success replaces displayed details only after a valid response.
Save failures preserve input. Conflicts and uncertain outcomes disable another
save and offer **Load current profile for review**; this performs GET only and
shows current values alongside the unchanged draft. The user must deliberately
keep the draft using the reviewed version, then choose Save changes for a new
write, or discard the draft and adopt the current read. A reconciliation read
does not claim the original uncertain write succeeded. Cancelling/closing a form
does not undo an earlier server commit; refresh before deciding to edit again.

The memory controller lives outside the access gate so temporary identity checks
can hide the screen without erasing a same-actor draft. Data is not exposed until
that staff identity is validated again. Confirmed identity/role/membership changes
clear it, abort old client requests and ignore late responses; aborting a client
request is not proof that a server transaction was cancelled. No drafts/selection/
business-profile data are put in local storage or URLs. Last-loaded data is kept
with explicit error feedback after failed refreshes; malformed success is never
treated as an empty profile. Legacy demo identities cannot use this client.

## Setup and verification

Use [backend setup](../README.md) and [frontend proxy setup](../../docs/frontend-auth.md).
Apply migrations before starting the server:

```powershell
# Repository root, with a dedicated local backend/.env already configured:
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
# In another terminal:
npm.cmd run dev
```

Vite proxies both `/auth` and `/api` to the same local `AUTH_PROXY_TARGET`
(default http://127.0.0.1:3001), preserving Origin and HttpOnly cookies. This
server-only target remains separate from VITE_API_BASE_URL. Static production
hosting needs a same-origin HTTPS reverse proxy for both paths; it is not deployed
or verified here. `npm run preview` does not provide that production proxy.

Development seeds remain disabled/pending and do not grant access. Existing
approved restaurant records and explicitly provisioned memberships are required;
no onboarding/approval shortcut is added. The optional browser runner creates
approved **synthetic disposable fixtures** for immediate review, not persistent
production accounts:

```powershell
npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd --prefix backend test
git diff --check

# Optional browser verification: replace this placeholder with an existing local tool.
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
npm.cmd --prefix backend run test:frontend
npm.cmd --prefix backend run test:frontend-profile
```

Unit/controller tests inject transport results. PostgreSQL tests cover actual
ownership/CSRF, revocation during a blocked write, valid and rejected fields,
stale concurrent updates, rollback and real Node restarts. Browser checks use the
real API and disposable PostgreSQL at 360/390/768/1440px; rejected/missing read
responses are explicitly intercepted, while successful saves/conflicts/commit-with-
lost-response cases use actual database writes. External requests are blocked.
The runner prints a temporary screenshot/report directory and stops all owned
browsers, servers and private database processes.

Menu is now connected separately through the [Milestone 18 contract](restaurant-menus.md).
Incoming orders, admin review, student verification submission and live student
ordering remain unavailable for real sessions. Restaurant onboarding/approval,
campus management and production HTTPS/cookie/proxy behavior remain outside this
milestone. Frontend route gates are not security for the unchanged raw legacy API.
