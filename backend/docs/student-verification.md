# Student verification requests and review (Milestone 21)

This service records requests and decisions; a request, email domain or campus
selection is **not proof of enrollment**. No ID number, file, document URL or
evidence is collected. Student email verification remains independent.
Live checkout and order creation remain unavailable even for verified accounts.

## Local setup and approval policy

Follow [backend setup](../README.md), then from the repository root in PowerShell:

```powershell
npm.cmd --prefix backend run db:migrate
npm.cmd --prefix backend start
# In another terminal:
npm.cmd run dev
```

The server-only setting in ignored `backend/.env` defaults to:

```dotenv
STUDENT_MANUAL_REVIEW_POLICY=disabled
```

Students can submit requests and admins can reject with a useful reason. Approval
is blocked by the server, and the admin approval option is disabled. For **explicit
local development/test only**, set `STUDENT_MANUAL_REVIEW_POLICY=local-external-attestation-v1`
and restart the backend. An admin must then attest that enrollment was checked
outside this app and give a short non-sensitive note. This is not document
verification. Production mode refuses to start with the enabled local policy;
unrecognized values also fail configuration. No browser flag can enable policy.

Use synthetic accounts provisioned by the existing local command. No credentials
or evidence belong in browser storage, URLs, `VITE_*`, notes or logs.

## HTTP contract

Same-origin `/api` routes use the existing session cookies. Every mutation first
gets the current `/auth/csrf` proof and sends `X-CSRF-Token` plus JSON and a trusted
Origin. Current active role/session/CSRF is checked again inside the transaction.
Success is HTTP 200 with canonical state. Unknown/privileged command fields are
rejected, including student IDs, campus IDs, reviewer IDs, result overrides and evidence.

| Endpoint | Access | Command / response |
| --- | --- | --- |
| `GET /api/student/verification` | Active student, own session only | `{verification:{status,version,campusId},attempts,policy}` |
| `POST /api/student/verification/requests` | Active student | `{version}` from current verification state; returns canonical own state |
| `GET /api/admin/student-verifications` | Active admin | `{requests,policy}`, including earlier attempts |
| `GET /api/admin/student-verifications/:attemptId` | Active admin | `{request,history,policy}` for the owning student's attempts |
| `POST /api/admin/student-verifications/:attemptId/review` | Active admin | `{version,decision,reason,enrollmentAttested}`; returns canonical detail |

`decision` is `verified` or `rejected`. Reasons/notes are trimmed plain text of
10–1000 Unicode characters. Approval requires the enabled policy and
`enrollmentAttested:true`; rejection requires `false` and a useful explanation.
Admins cannot review their own requests, including under stale identity data.
Inactive target accounts cannot be reviewed. List/detail reads omit email,
credentials, session data and verification evidence.

Each attempt exposes `{id,number,campusId,status,version,submittedAt,previousAttemptId,review}`.
A pending attempt has `review:null`; a final review has
`{decision,reason,enrollmentAttested,policy,at}`. Only admins additionally receive
`studentId,studentName,accountStatus` and review `actorId`. Policy exposes
`{mode,approvalEnabled,evidenceUploadAvailable:false}`. Timestamps are recorded
database timestamps. No previous attempts or decisions are fabricated for legacy
profile states; they are displayed honestly without invented history.

## Concurrency, history and recovery

- Migration `007_student_verification.sql` adds profile versions, linked numbered
  attempts with campus snapshots, one-pending-per-student uniqueness, and immutable
  reviews. Existing migrations and verification statuses are preserved.
- Only Not submitted or Rejected can submit. Resubmission adds a new attempt;
  earlier decisions remain intact. Already Pending/Verified and stale requests
  return 409 `VERIFICATION_CONFLICT`.
- Reviews require a Pending attempt and its expected version. Student/profile
  locks serialize concurrent submission/review. Attempt, history and profile
  status/version update atomically; a failed review insert rolls back everything.
- `/auth/me` reads the committed profile verification status on every request.
  Student refresh and confirmed submission deliberately refresh frontend identity.
  Session roles/verification supplied by the client are never authoritative.
- The UI retains drafts on failures/conflicts. Network loss, 5xx or an invalid
  mutation receipt is uncertain; no write is automatically repeated. The UI blocks
  another mutation until deliberate read-only state/history reconciliation and
  adoption. Reconciliation does not claim the earlier write succeeded. Closing an
  uncertain dialog preserves its in-memory draft for resuming; page refresh loses
  the draft, while recorded attempts/reviews remain in PostgreSQL.
- Guest/staff/admin cannot use student endpoints, students/staff cannot use admin
  endpoints, and student reads accept no client-selected identity. Frontend gates
  reduce accidental access; server checks enforce actual permissions.

## Verification commands and remaining work

```powershell
npm.cmd test
npm.cmd run build
npm.cmd run lint
npm.cmd --prefix backend test
git diff --check
# Optional, using an already installed Playwright module and Edge:
$env:PLAYWRIGHT_MODULE_PATH = 'C:\path\to\existing\node_modules\playwright\index.mjs'
npm.cmd --prefix backend run test:frontend-verification
```

Backend tests and this browser runner create guarded disposable local PostgreSQL
clusters, ignoring configured application databases. Tests use only synthetic
identities; browser external requests are blocked. The policy switch in the runner
is test-process-only and is not imported by the application. Existing isolated
role/admin harnesses retain their separate in-memory services and are excluded
from production frontend output.

Before operational verification: agree on accepted evidence, enrollment eligibility,
expiry/reverification, reviewer procedures, appeals and retention/deletion; implement
private evidence storage and access/audit controls. No duration, approved email
domain, accepted document type or guarantee is invented here. Append-only history
is an integrity safeguard, not a settled retention policy. Production HTTPS,
reverse-proxy/cookie behavior and a production review policy remain separate work.
