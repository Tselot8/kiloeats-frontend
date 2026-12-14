# Admin restaurant access (Milestone 20)

Authenticated admins can review **existing database restaurant records**, assign
eligible existing staff accounts and revoke individual memberships. There is no
public restaurant application, onboarding form, account/password creation API,
student-verification review, reopening, suspension, deletion or appeals workflow.

## Routes and payloads

All endpoints are below `/api/admin` and require a current active admin session:

| Endpoint | Request | Successful response |
| --- | --- | --- |
| `GET /restaurants` | No query fields | 200 `{restaurants:[restaurant]}`; pending/approved/rejected records |
| `GET /restaurants/:id` | None | 200 `{restaurant,memberships,audit}` |
| `GET /staff-accounts` | No query fields | 200 `{accounts:[{id,name}]}`; active existing restaurant-staff only |
| `POST /restaurants/:id/review` | `{version,decision,reason?}` | 200 canonical detail; decision is approved or rejected, pending only |
| `POST /restaurants/:id/memberships` | `{userId,version,reason?}` | 200 canonical detail; approve/create one staff membership |
| `POST /restaurants/:id/memberships/:userId/revoke` | `{version,reason}` | 200 canonical detail; revoke an approved membership |

Restaurant DTO: `{id,name,location,openingHours,cuisineType,campusIds,status,version,createdAt,selfReviewBlocked}`.
Names/business fields/creation times are recorded values; nullable business fields
are empty strings. Campus coverage is view-only. No submitted application date or
applicant name is invented. The review `version` is separate from profile versions.

Membership DTO: `{userId,name,accountStatus,status,revoked,version}`. Status remains
the existing pending/approved/rejected schema value. Revocation records rejected
status plus `revoked_at`; the UI displays **Revoked**, distinct from an earlier
rejected/pending request. Disabled-account memberships remain visible and may be
revoked, even though disabled accounts already cannot access management.

Audit DTO: `{id,actorId,actorKind,targetUserId,action,reason,previousStatus,status,version,at}`.
Actions are restaurant-approved, restaurant-rejected, staff-assigned, staff-revoked.
Actor UUIDs identify authenticated admins; local-provisioning entries have a null
actorId and an explicit local-command label, not a fictional authenticated admin.
No password/hash, token/session, account email, student evidence or verification
details are returned or stored in this audit. Account UUID/name is sufficient for
explicit assignment; no public role selection or silent promotion is supported.

Unknown/privileged input fields are rejected, including actor IDs, role, approval
overrides, applicant links, campus coverage, restaurant IDs or passwords. Reasons
are plain text without control characters, at most 1000 Unicode characters after
trimming. Rejection and revocation need a useful reason of at least 10 characters;
approval/assignment notes are optional. No eligibility/document policy is implied.

## Authorization, versions and atomicity

- Guests receive 401; students, staff and demoted admins receive 403. Disabled
  accounts or expired/revoked sessions cannot read or write. Every endpoint uses
  current database permissions and rechecks the active admin/session inside its
  transaction. Reads use repeatable-read snapshots. Body limit remains 8 KiB.
- POST requires JSON, exact trusted Origin, HttpOnly session cookie and current
  X-CSRF-Token. The client reads `/auth/csrf` before each explicit POST. No mutation
  is automatically retried. No wildcard credentialed CORS is added.
- Account locks precede sessions, restaurant and membership locks, matching the
  existing login/provisioning/profile/menu helpers. Assignment locks and checks
  the existing target account (active restaurant-staff) and approved restaurant;
  it never changes the account role/state. Revocation can remove an existing grant
  for a disabled staff account without reactivating it.
- Review requires the current restaurant review version and pending status.
  Final approved/rejected records cannot be reopened through any review action.
  Assignment requires the current **membership** version: 0 means no pair exists,
  otherwise the row's positive version. An already-approved membership conflicts.
  Revocation requires an approved row and its positive version. Versions range
  up to 2147483646 for mutations, incremented by database triggers.
- Restaurant row locking serializes same-restaurant admin operations. Membership
  versions and unique user/restaurant keys prevent concurrent absent-pair assigns
  from producing duplicate grants; stale or duplicate actions return 409
  ACCESS_CONFLICT without another audit record. Direct SQL membership updates also
  increment their version. No whole-membership-list replacement is used.
- Actor/target/action/time/version/reason audit rows are inserted in the **same
  transaction** as the change. Audit failure rolls back both data and version.
  Audit UPDATE, DELETE and TRUNCATE are rejected by an append-only trigger. This
  is not protection against a database owner who can remove triggers; production
  needs separate least-privilege runtime/migration roles and protected backups.

Other errors use `{error:{code,message}}`: 400 INVALID_ACCESS_COMMAND,
INELIGIBLE_STAFF or invalid query; 401 LOGIN_REQUIRED; 403 ACCESS_DENIED,
SELF_REVIEW, origin/CSRF rejection; 404 RESTAURANT_NOT_FOUND; 415 non-JSON;
413 oversized JSON; generic 500. Lost responses, timeouts, 5xx and malformed success
after sending a write are uncertain, not evidence of rollback.

## Self-review and migration

`006_admin_restaurant_access.sql` adds restaurant `approval_version`, optional
internal `applicant_user_id`, membership version/revocation metadata and an
append-only restaurant_access_audit table. Migrations 001–005 and existing records
are preserved. There are no invented historical audit rows or default approvals.

The optional applicant FK allows internal provenance to identify a related admin.
No public or admin endpoint sets it in this milestone. Existing unknown applicants
remain null; unknown legacy relationships cannot be inferred. Review and access
mutations reject an actor linked as applicant or **any** membership to that
restaurant. The current single-role/composite FK schema already prevents active
admin accounts from simultaneously being staff members; the relationship check is
also retained defensively. Related records are read-only for that admin and must
be handled by another admin. No applicant can assign themselves a role.

Restaurant approval affects the existing public catalog only where configured
campus coverage exists. Approval does not assign anyone or configure coverage.
Assignment/revocation changes current profile/menu authorization on subsequent
requests; it does not disable the user or affect other restaurants. Legacy merchant
APIs, student verification, ordering and delivery behavior remain unchanged.

The local `account:provision` command remains the way to create privileged accounts
with its hidden password prompt; no default credentials or public admin signup.
Its existing explicit staff-assignment path now clears revocation metadata and
records a local-provisioning audit row atomically. An already-approved pair is a
no-op. The local label does not identify a specific OS operator; production
provisioning identity/approval controls remain separate work. Disabled seed accounts
remain unchanged, and no automatic admin account is created.

## Frontend and recovery

`/admin?section=restaurants` uses the dedicated authenticated client. The existing
layout/styles, section navigation and native accessible dialogs are reused. Only
authorized admins mount the data view. `/admin` and `?section=students` keep student
reviews explicitly unavailable; the synthetic review harness remains independent.

Actions show pending and canonical success/failure, prevent duplicates and retain
input after failures. Background same-actor identity checks hide the workspace
without losing drafts. Confirmed identity/role changes clear it, abort old client
requests and ignore late responses. No admin draft/data is put in browser storage.

Conflicts/uncertain results disable another write and offer a deliberate GET of
the record/audit. Using the current state does not claim the earlier write succeeded.
Only still-eligible actions may explicitly keep input using a reviewed version,
then require another confirmation. Terminal reviews cannot be rebased/reopened.
Escape/Cancel on uncertain results retains a suspended draft and **Resume access
check** action; resolution is read-only. Full refresh loses memory drafts, so reload
the current record and audit before another decision. No automatic write retry.

## Local setup and verification (PowerShell)

Use the [backend setup](../README.md) and [frontend proxy setup](../../docs/frontend-auth.md).
From root with a dedicated local backend/.env, apply migration 006 before starting:

```powershell
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
# Another terminal:
npm.cmd run dev

npm.cmd run build
npm.cmd run lint
npm.cmd test
npm.cmd --prefix backend test
git diff --check

# Optional existing local browser tool, not an application dependency:
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
$env:PG_BIN = 'C:\Program Files\PostgreSQL\17\bin'
npm.cmd --prefix backend run test:frontend-admin
```

Tests use only synthetic accounts and disposable PostgreSQL, including actual
HTTP writes, restart persistence, audit rollback and append-only checks. Browser
rejected/lost responses are explicitly intercepted; successful writes and conflict
results use the local backend. Owned servers/databases are stopped/removed. No
remote database, Render call, real credentials, ID or external message is used.
Production HTTPS/cookies, multi-process deployment and audit-retention/backup
policy are not verified or decided. Student review/evidence policy remains open.
