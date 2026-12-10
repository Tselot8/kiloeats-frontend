# Backend authentication contract (Milestone 15)

This is a real **local backend** contract. Milestone 16 connects frontend
signup/login/logout and identity through the [same-origin development proxy](../../docs/frontend-auth.md).
Operational role/order fixtures remain isolated. Nothing contacts the legacy Render service. No menu,
order, verification-review or evidence-upload endpoints are added.

## Local configuration and startup

Follow [PostgreSQL setup](../README.md) first. From `backend`:

```powershell
npm.cmd ci
# If no .env exists yet:
Copy-Item .env.example .env
# Edit local DATABASE_URL placeholders. Add the new auth settings below to an
# existing .env; do not overwrite existing local credentials with the example.
npm.cmd run db:migrate
npm.cmd start
```

Server-only configuration, in addition to the database/HTTP settings:

```dotenv
TRUSTED_ORIGINS=http://localhost:5173,http://127.0.0.1:3001
SESSION_COOKIE_SECURE=false
SESSION_IDLE_SECONDS=1800
SESSION_ABSOLUTE_SECONDS=28800
```

`TRUSTED_ORIGINS` and `SESSION_COOKIE_SECURE` are required to start the HTTP
server. Origins must be explicit canonical origins, without wildcards, credentials,
paths, trailing slashes, queries or fragments. HTTP origins are allowed only on
local loopback in development/test; production mode requires HTTPS origins and
Secure cookies. Database tools do not require auth settings. All database access
remains loopback-only. There is no deployed HTTPS/proxy configuration in this milestone.

Use consistent hostnames when testing cookies: `localhost` and `127.0.0.1` are
different cookie hosts. Configured cross-origin requests have exact reflected
origins and `Access-Control-Allow-Credentials: true`; there is no wildcard CORS.
Only GET/POST and Content-Type/X-CSRF-Token are allowed by preflight. No CORS
policy is added to the legacy service. SameSite=Lax requires a same-site future
frontend/API arrangement; arbitrary cross-site cookie deployment is unsupported.

## Endpoints

All responses have `Cache-Control: no-store`. Errors have
`{ "error": { "code": "...", "message": "..." } }` without submitted values,
database details, passwords or hashes. Request bodies are limited to **8 KiB**.

| Method/path | Request | Confirmed response |
| --- | --- | --- |
| `GET /auth/csrf` | Existing session cookie if any. An Origin header, when present, must be trusted. | 200 `{ "csrfToken": "<opaque synchronizer token>" }`. Creates an anonymous session cookie if no valid session exists; otherwise returns its existing token. |
| `POST /auth/register` | JSON `{ "name", "email", "password", "campusId" }`, trusted Origin, cookie and X-CSRF-Token. | 201 `{ "status": "registered" }`. Creates an active **student** and campus profile transactionally. Verification is `not-submitted`; email verification stays unset. Does not log the student in. |
| `POST /auth/login` | JSON `{ "email", "password" }`, trusted Origin, cookie and X-CSRF-Token. | 200 `{ "identity": <server identity>, "csrfToken": "<new token>" }` and a **new** session cookie. The previous session ID and CSRF token stop working. |
| `POST /auth/logout` | Empty body or JSON `{}`, trusted Origin, cookie and X-CSRF-Token. | 204 after database revocation, with the cookie expired. A valid anonymous session may also be discarded this way. |
| `GET /auth/me` | Session cookie if any. | 200 ready identity; no valid authenticated session gives `{ "status": "ready", "role": "guest" }`. Database/identity failures give errors, not a fabricated guest success. |

Mutation bodies reject **every unknown field**, including `role`, owner/admin
selection, account status, verification, memberships and password confirmation.
Registration accepts an email of at most 254 input characters with basic email
syntax, a trimmed name of 1–120 Unicode characters, a supported campus ID, and
a password of **15–128 Unicode characters**, at most 512 UTF-8 bytes. Passwords
are not trimmed or normalized and have no character-class rules. Login accepts
existing nonempty passwords within the same upper bounds. Campuses are looked
up in PostgreSQL: `aau-4k`, `aau-5k`, `aau-6k`, `yared-music-school`.

The Milestone 16 signup adapter removes the unsupported phone field and aligns
password validation with this contract. The old phone-bearing payload is rejected.
Authentication uses its own same-origin path, never the legacy merchant API setting.

Validation failures return 400; unsupported content types return 415. A duplicate
case-insensitive email returns generic registration-unavailable 409; registration
therefore still reveals an availability distinction and is rate-limited. Signing
up while authenticated returns 409 (sign out first). Validly shaped login attempts
for unknown accounts, wrong passwords and disabled accounts all give the **same**
401 `INVALID_CREDENTIALS`. Missing/invalid origin or CSRF proof gives 403. Rate
limits give 429 with Retry-After; capacity exhaustion gives 503 `AUTH_BUSY`.
Unexpected failures return generic 500; there is no automatic mutation retry.

## Cookie and CSRF lifecycle

1. Fetch `/auth/csrf` with credentials enabled. Keep its token in application memory.
2. Send the cookie, exact trusted Origin and `X-CSRF-Token` on **all** auth POSTs,
   including signup/login/logout. JSON alone or SameSite alone is not CSRF proof.
3. After login, keep the **new** returned CSRF token; the browser installs the
   rotated cookie. Do not keep using the pre-login token. Login rotations are
   transactional: concurrent logins sharing an old session cannot both win.
4. A CSRF error/expired session requires a new read of `/auth/csrf`; do not repeat
   writes automatically. Logout only claims success after database deletion.

Tokens never belong in URLs, logs, local storage or session storage. The session
ID is a cryptographically random 256-bit bearer value in an **HttpOnly** cookie;
only its SHA-256 digest is stored in PostgreSQL. Independent synchronizer tokens
are stored server-side and deliberately returned to the permitted caller. They
cannot replace a session cookie. Session cookies use Path=/, SameSite=Lax, no
Domain, an absolute expiry and, when configured Secure, the
`__Host-kiloeats_session` name. Explicit local HTTP mode instead uses
`kiloeats_session`. Production cannot disable Secure.

Authenticated idle expiry defaults to **30 minutes**, absolute expiry to **8 hours**;
anonymous sessions have a **10 minute** absolute ceiling. Valid session reads
renew idle time only up to the original absolute deadline, using the database
clock. Configurable idle seconds must be 60–86400; absolute seconds 60–604800;
idle cannot exceed absolute. Restarting Node preserves sessions in PostgreSQL.
Disabling an account or changing its password hash revokes **all** its sessions
through a database trigger, including dormant sessions; reactivation does not
revive them. No password-change/reset endpoint is introduced.

Expired/revoked IDs cannot authenticate. Stale cookies are ignored rather than
cleared by ordinary reads, preventing a late stale response from overwriting a
concurrent rotated cookie. CSRF bootstrap replaces them; logout explicitly clears
the cookie. Serialize auth operations in a future client to avoid racing cookie
responses between tabs. There is no remember-me or refresh-token scheme.

## Identity and server access checks

`/auth/me` and login return server-derived identity compatible with the existing
frontend boundary, with additional account/membership information:

```json
{
  "status": "ready",
  "role": "student",
  "accountStatus": "active",
  "emailVerified": false,
  "user": {
    "id": "<database UUID>",
    "name": "<display name>",
    "email": "<account email>",
    "campusId": "aau-4k"
  },
  "verification": { "status": "not-submitted" }
}
```

No phone, evidence, hash, session ID or password is returned in identity JSON.
Enrollment verification stays independent of email ownership. Review reasons and
attempt history remain unimplemented. An inconsistent student profile fails closed.

Staff identity includes only that account's `memberships`, with restaurant UUID,
name, membership `status` and `restaurantStatus`. Exactly one fully approved
membership also supplies the frontend's `restaurantId`/`restaurantName`. Zero or
multiple eligible restaurants are not silently assigned a workspace: later frontend
integration must handle that case and select an explicit authorized membership.

`src/auth/access.js` exports authenticated, student, verified-student, admin and
restaurant-specific staff checks. **Mount `auth.loadSession` first**; it reloads
the current account, verification and memberships from PostgreSQL on every request.
No role or restaurant header/body claim is trusted. The staff check requires an
active staff account, matching approved membership and approved restaurant;
restaurant A membership cannot grant B access. Admins have no implicit staff
bypass. Role, verification and approval changes take effect on the next request.
Future business writes must recheck permissions inside their transaction as well.
For future cookie-authenticated mutations also compose trusted-origin and CSRF
middleware; role checks alone are not CSRF protection.

Probe routes demonstrating these checks live **only in tests**. The normal server
has the Milestone 17 [owned staff profile API](restaurant-profiles.md), but no
other business endpoints or public provisioning routes.

## Local privileged provisioning

From `backend`, after local database configuration/migrations:

```powershell
npm.cmd run account:provision
```

Use a private interactive terminal. Choose `create-admin`, `create-staff` or
`assign-staff` and confirm `PROVISION LOCAL ACCESS`. New passwords and confirmation
are read without echo, never from arguments or environment variables. New accounts
are active and use the same Argon2id hashing. `create-staff` can leave membership
unassigned, or assign an explicitly entered **approved** restaurant. `assign-staff`
requires an existing active staff UUID and approved restaurant UUID, and explicitly
approves that restaurant-specific membership. It does not approve restaurants.
Creation/assignment is transactional. Existing accounts/roles/passwords are not
overwritten; disabled synthetic seed accounts remain unchanged and cannot be assigned.
There is no default privileged account or password, student-verification override,
password reset or public privileged registration.

This is a trusted **local database operator** command, not a web administration
endpoint or a production provisioning process. Possession of local database
credentials is its authority. It refuses remote/unnamed/production databases.
Restaurant approval/review APIs are not implemented yet.

Expired sessions are removed on presentation. For other expired rows run:

```powershell
npm.cmd run sessions:prune
```

This removes at most 1000 expired sessions per explicit run, retaining valid ones.
No background cleanup scheduler is installed.

## Abuse protection, tests and remaining limitations

Per Node process, fixed-window limits are: CSRF bootstrap 60/IP/15 minutes,
login 30/IP/15 minutes plus 10/normalized-email/15 minutes, registration 5/IP/hour.
All attempts count. Email keys are hashed; no credentials are stored in buckets.
The map has at most 10,000 active keys and fails closed at capacity; expired keys
are pruned. At most four password-processing operations run concurrently, with no
unbounded queue. A conservative Retry-After of one hour is returned for rate limits.
Shared university NATs and targeted account lockouts need policy/tuning before
real use. Limits reset on restart and are **not shared between server processes**.
Deployment needs durable/distributed enforcement; these are bounded local guards,
not a claim of production abuse resistance. Proxy headers are not trusted.

`npm test` runs unit tests and two independent disposable PostgreSQL clusters:
foundation regressions and authentication integration. Synthetic identities only;
no real credentials, remote database or live service is involved. Tests cover
atomic registration/rollback, hashing, privilege rejection, CSRF/CORS, rotation,
expiry, logout, dormant revocation, actual Node restarts, current roles/ownership,
provisioning, rate limits and safe application error output. The hidden prompt is
tested with a synthetic terminal; production HTTPS/browser-cookie and proxy
deployment are not verified or provided here. SQL migrations 001/002 are unchanged.

Argon2id parameters are 19 MiB, two iterations, one lane with per-password salts,
using the maintained [node-argon2 implementation](https://github.com/ranisalt/node-argon2)
and [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).
The CSRF design uses the [OWASP synchronizer-token guidance](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).
Do not enable credential/body/SQL-parameter logging in a later proxy or database
configuration. Passwords are transient process inputs; JavaScript cannot guarantee
immediate erasure of strings from memory.

Before deployment or operational integration: agree enrollment/evidence/review policies, build
private review storage and server review APIs, plan audited staff/admin provisioning,
choose TLS/proxy/cookie topology and distributed abuse protection, configure DB
backups and least-privilege runtime versus migration credentials, and align the
future business adapters deliberately. Email verification/delivery, resets,
uploads, menu/order/payment APIs and student checkout integration remain out of scope.
