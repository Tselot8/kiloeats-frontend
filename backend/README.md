# KiloEats local backend

Milestone 14 adds a separate, local-only Express API and PostgreSQL schema;
Milestone 15 adds backend authentication, sessions and access checks. It is
connected to frontend authentication/identity in Milestone 16 and the
[owned restaurant profile API](docs/restaurant-profiles.md) in Milestone 17.
Milestone 18 adds [owned menu items](docs/restaurant-menus.md), durable creation receipts
and versioned archival. Milestone 19 adds [public campus/restaurant/menu reads](docs/public-catalog.md),
with approved coverage and a separately versioned frontend cart. Milestone 20 adds
[admin restaurant decisions and staff access](docs/admin-restaurant-access.md), with
version checks and atomic append-only audit. Milestone 21 adds [student verification requests and review](docs/student-verification.md), with persistent attempts/history and disabled-by-default approval. Evidence collection and payment collection remain unavailable. Frontend demos and the legacy merchant
service remain unchanged. Milestone 22 adds [local delivery configuration and student quotations](docs/delivery-quotes.md)
with authoritative menu totals, fees below 100 ETB and version/expiry checks.
`npm.cmd --prefix backend run delivery:configure` configures explicit local values;
no operational drop-offs or fees are seeded. Milestone 23 adds [verified-student submission and private durable receipts](docs/student-order-submission.md). Milestone 24 connects owned restaurant processing; Milestone 25 adds owned student history and Pending-only cancellation.
The empty root `server.js` and legacy JSON files are
left intact; they are not this server.

## Requirements

- Node.js 22+ and npm (Node 22.14.0 / npm 10.9.2 used for verification).
- PostgreSQL 17+ server tools: `initdb`, `pg_ctl`, `createuser`, `createdb`, `psql`.
  PostgreSQL 17.6 is installed on the verification machine.
- `npm ci` in the repository root for the shared ESLint command; `npm ci` in
  `backend` for the separately locked Express and pg runtime dependencies.

Argon2 is the only additional authentication dependency; passwords use Argon2id.
There is no Docker, ORM, dotenv or SQLite substitute.
Node loads the server's ignored `.env` using its native `--env-file` option.

## Windows PowerShell setup

The following is **manual local development setup**, not part of the automated
tests. Choose a dedicated local database. Do not use an existing application
database, remote service or production credentials. If you already created this
role/database, skip their creation; the commands intentionally do not replace them.

```powershell
# Adjust if PostgreSQL was installed elsewhere.
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'

# A local PostgreSQL service must be running for this manual setup.
# PostgreSQL prompts for the administrator's password if required, and for
# a NEW local application-role password. Neither is placed in shell history.
& "$env:PG_BIN\createuser.exe" -h 127.0.0.1 -p 5432 -U postgres --pwprompt --no-superuser --no-createdb --no-createrole kiloeats_local
& "$env:PG_BIN\createdb.exe" -h 127.0.0.1 -p 5432 -U postgres --owner=kiloeats_local --template=template0 kiloeats_dev

# From the repository root:
npm.cmd ci
Set-Location backend
npm.cmd ci
Copy-Item .env.example .env
# Edit .env locally: replace YOUR_LOCAL_USER with kiloeats_local and the
# password placeholder with the chosen password (URL-encode reserved characters).
# Keep DATABASE_URL out of VITE_* variables, source files and logs.
# Set the explicit TRUSTED_ORIGINS and SESSION_COOKIE_SECURE values from the
# example; existing Milestone 14 .env files need these new auth settings too.
# Include http://127.0.0.1:5173 when using the default Vite development URL.

npm.cmd run db:migrate
npm.cmd run db:status
npm.cmd run db:seed
npm.cmd start
```

In a second PowerShell window:

```powershell
Invoke-RestMethod http://127.0.0.1:3001/health
Invoke-RestMethod http://127.0.0.1:3001/ready
```

Stop the server with Ctrl+C. For watch mode use `npm.cmd run dev`.
On other platforms use `npm` and put the PostgreSQL binaries on `PATH`, or set
`PG_BIN` to their directory. `createuser` / `createdb` accept the same arguments.

## Commands (from `backend`)

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the backend's own lockfile; leaves frontend versions alone. |
| `npm start` | Load `.env` and start the loopback-only HTTP server. |
| `npm run dev` | Same server with Node watch mode. |
| `npm run db:migrate` | Apply pending versioned SQL migrations to the configured local dev/test database. |
| `npm run db:status` | Read migration counts/checksums; makes no schema changes. |
| `npm run db:seed` | Insert synthetic disabled development accounts and pending restaurants/memberships. |
| `npm run account:provision` | Interactive local-only admin/staff creation and explicit staff assignment; hidden password input. |
| `npm run sessions:prune` | Remove at most 1000 expired session rows per explicit run. |
| `npm run test:frontend` | Optional full-stack browser journeys using existing local Playwright/Edge and a disposable PostgreSQL cluster; see frontend guide. |
| `npm run test:frontend-profile` | Optional profile selection/edit/conflict/recovery browser checks against disposable PostgreSQL. |
| `npm run test:unit` | Configuration, HTTP error/liveness/readiness and runner safety tests; no database. |
| `npm run test:db` | Initialize, test, stop and remove a fresh private PostgreSQL cluster. |
| `npm test` | Unit tests followed by the real PostgreSQL integration tests. |

From the repository root, `npm run lint` checks both frontend and backend JS;
`npm run build` and `npm test` still apply only to the frontend. Backend commands
can also be invoked with `npm --prefix backend ...` from the root.

## Configuration and endpoints

`DATABASE_URL` is required, including an explicit user, password and database.
The example contains placeholders only and is rejected until edited. The URL
must use PostgreSQL on literal loopback or `localhost` (normalized to loopback),
with no URL options, query or fragment. No `PGHOST` / `PGDATABASE` fallback is
used. `HOST` defaults to `127.0.0.1` and accepts loopback only; `PORT` defaults
to 3001. `NODE_ENV` defaults to `development` and is validated. This deliberately
does not provide remote-database, TLS, public listening or deployment settings.
Never log the URL or store it in public frontend configuration.

| Endpoint | Behavior |
| --- | --- |
| `GET /health` | 200 `{ "status": "ok" }` while the HTTP process is alive; no DB query. |
| `GET /ready` | 200 `{ "status": "ready" }` only when PostgreSQL is reachable and all checked-in migrations match the applied versions/checksums; otherwise 503 `{ "status": "unavailable" }`. |

The server also requires explicit auth origins and cookie configuration; see the
[authentication endpoint and security contract](docs/authentication.md) for all
`/auth` routes, fields, cookie/CSRF flow, expiries, limits and provisioning.

Responses are not cached. Unknown paths return JSON 404. Invalid JSON and bodies
over 8 KiB have safe 400/413 responses. Central error handling does not return
stack traces, SQL, request contents or connection details. Startup refuses missing
configuration. A valid configuration with an unavailable database still starts
HTTP: health works, readiness stays 503. No migrations run automatically at startup.
Credentialed CORS is restricted to explicit trusted origins on `/auth` and `/api`; no
legacy-service CORS changes are added. Milestone 16's frontend development proxy
forwards both namespaces with the original browser origin; see [exact frontend setup](../docs/frontend-auth.md).

## Schema and migrations

`001_accounts_access.sql` creates users, campuses, student profiles, restaurants,
restaurant staff memberships and campus coverage. `002_campuses.sql` inserts
exactly the four agreed campus IDs/names. `schema_migrations` records version,
filename, SHA-256 checksum and application time. SQL line endings are normalized
before hashing so Windows checkouts do not cause false checksum mismatches.
`003_sessions.sql` adds persistent anonymous/authenticated sessions and account-
change revocation triggers. Existing migration files are not changed.
`004_restaurant_profiles.sql` adds nullable business fields and a version trigger
without changing approval/ownership/coverage; see the profile contract.
`005_restaurant_menu.sql` adds owned item UUIDs, ETB integer minor units,
availability/archival/version constraints and transactional creation receipts.

- Users have one platform role (`student`, `restaurant-staff`, `admin`), a
  case-insensitively unique email, display name, `active`/`disabled` status,
  password-hash column and separate optional email-verification timestamp.
  Disabled accounts may lack a hash; active accounts require a nonblank hash.
  Milestone 15 registration/provisioning writes Argon2id hashes; seeds remain disabled.
- Student profiles reference one campus and use `not-submitted`, `pending`,
  `verified`, `rejected`. Email ownership does not grant student verification.
- Restaurant approval and each staff membership's approval are separate
  `pending`/`approved`/`rejected` decisions. Composite foreign keys prevent
  non-students getting student profiles or non-staff getting staff memberships.
- Memberships and coverage have composite uniqueness; campus/restaurant/user
  references have foreign keys. Deletions of referenced records are restricted;
  no automatic retention or deletion policy is established.

Migration/seed commands refuse production mode and remote/default databases.
Development database names must be `kiloeats_dev` or `kiloeats_dev_<suffix>`;
test names must be `kiloeats_test_<32 lowercase hex characters>`. They verify the
connected database name and loopback server address before schema/seed writes.
An unmanaged non-empty database is refused. Advisory locking rejects concurrent
setup; each SQL migration commits atomically with its version record. Re-runs
skip applied versions. Changed, missing or unknown applied migrations fail rather
than silently running again. Add a new migration instead of editing applied SQL.
There is intentionally no reset, drop, down-migration or production seed command.

The development seed inserts two visibly synthetic students, one staff account,
two pending restaurants, a pending staff membership and coverage across the four
campuses. All accounts are disabled with **NULL password hashes**; no admin,
password or usable login is created. Fixed IDs and conflict handling make re-runs
non-duplicating and preserve existing edits. Identity collisions or activated/
credentialed seeded accounts cause refusal instead of account replacement.

## Disposable PostgreSQL tests

```powershell
# From backend. No .env, running PostgreSQL service or existing DB is needed.
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
npm.cmd test
```

Tests ignore the configured application `DATABASE_URL`. The runner creates a
new marked directory in the OS temporary directory, initializes a private cluster
with a random per-run SCRAM password, and listens on a free **loopback** port.
It creates fresh `template0` databases with random names and ownership comments;
child integration tests require matching run tokens/comments before proceeding.
No existing database is dropped, truncated or reused, and no installed service
is started or stopped. The test-only cluster owner has privileges solely inside
that new cluster; it is not a production application-role example.

Cleanup validates the real temporary path and owner marker, stops only that
cluster, verifies its postmaster file is gone, then removes its directory. If safe
cleanup cannot be proved, it retains the directory and reports failure. Do not
run `test/database.test.js` directly with another database URL. Missing binaries,
permissions, unavailable process execution or startup failures are failures,
not skipped PostgreSQL checks. `initdb` must run as a normal OS user on Unix.

Tests cover fresh migration/seed setup, no-op re-runs, checksum refusal,
transaction rollback, non-empty database refusal, constraints, independent
verification states, CLI commands, actual HTTP startup, missing configuration,
and database-unavailable readiness. SQLite is not used.
Authentication tests run in a second fresh cluster and cover transaction rollback,
CSRF/origins, sessions, expiry/revocation, actual Node restarts, role/restaurant
checks, provisioning and abuse limits. No public probe routes are added.
Profile tests use a third fresh cluster and cover cross-restaurant denial,
transactional revocation checks, version conflicts, rollback and real server restarts.
Menu tests use a fourth fresh cluster: ownership/CSRF, same-name independence,
concurrent idempotent creation, receipt mismatch/reconciliation, archival, stale
updates, revocation races, rollback and persistence across actual Node restarts.
See the [menu contract](docs/restaurant-menus.md) for `test:frontend-menu` and payloads.
Public catalog tests use a fifth fresh cluster to verify approval, all four campuses,
coverage, archival/availability, unknown resources, field whitelists, session-free
reads and authenticated staff updates appearing on public reads. See
[public catalog/cart setup](docs/public-catalog.md) for `test:frontend-browsing`.
Admin access tests use a sixth fresh cluster: current admin/CSRF checks, applicant
self-review, eligible existing staff, concurrent decisions, revocation, audit rollback
and immutability, local provisioning and actual backend restart persistence. Apply
`006_admin_restaurant_access.sql` before starting; existing migrations are unchanged.
See [admin setup/contracts](docs/admin-restaurant-access.md) for `test:frontend-admin`.

See [frontend contract mapping and next milestones](docs/contracts.md).

## Milestone 23 readiness

Backend verified-student quote submission and owned receipts are now enabled,
using migration 009 and the existing same-origin session/CSRF client arrangement.
See [submission contract](docs/student-order-submission.md).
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
migration 010. See [restaurant order contract](docs/restaurant-orders.md).

## Milestone 25 readiness

Active students now have paginated owned history and current detail/receipt reads,
plus CSRF-protected, versioned Pending-only cancellation. Verification loss does
not revoke access to existing orders/cancellation. Cancelled is distinct from
Declined; Ready remains prepared and Delivered never records payment collection.
Cancellation and merchant acceptance/decline share the order lock, so only one
competing transition commits. Apply migration 011. See the [student history contract](docs/student-history.md).
No operational policy changes, payment controls or deployment are introduced.
