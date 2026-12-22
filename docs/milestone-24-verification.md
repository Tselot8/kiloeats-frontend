# Milestone 24 completion and verification

Milestone 23 was reviewed against its completion report/source hashes, checked
again, committed and pushed normally on `main` as:

`c483e0f75ad598a4a7a303484e1d445f2e847030`

`feat(orders): persist student submissions and recoverable receipts`

Remote `refs/heads/main` matched the local commit. Only reviewed Milestone 23
files/hunks were staged. Earlier visual refinement remains local and separate;
the four unused image candidates remain untracked. Milestone 24 is uncommitted.

## Implemented

- Additive migration 010 expands the lifecycle, adds order versions and versioned
  append-only history, protects item/financial/delivery snapshots, and indexes
  restaurant pagination. Migrations 001–009 are unchanged.
- Current active account/session, approved restaurant/membership and CSRF checks
  on restaurant-scoped list/detail and transition operations.
- Bounded newest-first UUID cursor pagination (default 10, maximum 20).
- Explicit Pending → Accepted/Declined, Accepted → Ready and Ready → Delivered.
  Decline requires a reason; Delivered requires a handoff confirmation. Delivered
  and Declined are terminal. No deletion, reopening or payment controls exist.
- Version preconditions and transactional status/history changes, including actor,
  time, previous/new state and reason. Duplicate/stale/concurrent decisions cannot
  overwrite another decision. Cash collection is never recorded automatically.
- `/orders` uses the new authenticated backend for real staff, with explicit
  selection for multiple memberships, private fulfillment details, confirmations,
  manual refresh/retry, last-successful timestamps, retained data/drafts, and
  read-only conflict/uncertainty recovery. Identity/restaurant changes clear private
  state and late results are ignored. Legacy fixtures remain isolated.
- Current student receipt reads show version/status/history while preserving
  snapshots. Real student history-list and cancellation remain disconnected.
- Existing tokens, styling/assets and dependency versions are preserved. Mobile
  View order focuses/scrolls to details; confirmation focus returns to the relevant
  action or detail heading. New styles are scoped to the merchant working screen.

See [the API and recovery contract](../backend/docs/restaurant-orders.md).
Run `npm.cmd --prefix backend run db:migrate` before starting the backend.

## Verification completed December 17, 2026

- Production build, lint, **322 frontend tests**, and `git diff --check`: pass.
  Vite reports a non-blocking 504.45 kB main-chunk advisory (146.72 kB gzip);
  no bundle refactor or dependency changes were added to suppress it.
- Backend suite: **39 unit tests** and **126 PostgreSQL leaf checks** across
  **10 fresh disposable clusters**, all passing. Outer test containers are not
  counted as separate cases. No SQLite substitution or remote database was used.
- Coverage includes current authorization/CSRF, disabled/revoked staff, cross-
  restaurant denial, restricted response fields, every lifecycle transition and
  terminal outcome, required reasons/attestation, strict payloads, bounded/scoped
  pagination, stale/concurrent duplicates, audit rollback, immutable snapshots,
  permissions revoked during a lock wait, and actual Node restart persistence.
- All **nine** isolated full-stack browser suites pass: restaurant orders,
  submission/receipts, delivery, authentication, profile, menu, browsing/cart,
  admin restaurant access and student verification.
- Merchant checks at **360, 390, 768 and 1440px** cover student checkout appearing
  in the correct restaurant, explicit selection/empty state, pagination, retained
  read/draft failures, accessible confirmations, keyboard focus/containment/Escape,
  duplicate prevention, uncertain acceptance with read-only reconciliation,
  Ready/Delivered and corresponding student receipt updates, cash separation,
  and no overflow. Additional scenarios verify stale decline input retention and
  successful decline. No page crashes or external requests were recorded.
- Production scan found no operational harness/fixture files, selected fixture
  markers, synthetic credentials, database URLs or private-key patterns.
- Compared 27 existing styling/asset/lock files with the previous source manifest:
  unchanged. Four unused image candidates remain untracked. Nothing is staged.

Older profile/menu browser assertions expected all order management to be
unavailable. They now check the actual authorized behavior: unassigned staff issue
zero order requests, and the remaining assigned restaurant has a genuine empty
backend list. Existing permission, failure and legacy-isolation checks remain.

One delivery harness run ended with a PostgreSQL client `ECONNRESET` before its
report. Its recorded postmaster was no longer running. The stopped, marked
temporary cluster was safely removed after verifying the exact path/owner marker
and process absence; its log was retained. A fresh-cluster rerun passed. No
application changes were made for this unreproduced test-environment interruption.

## Saved evidence

Logs, production scan, browser reports, source hashes and screenshots:

`C:/Users/tselo/AppData/Local/Temp/kiloeats-m24-1797454297886/`

The `restaurant-orders/` folder contains passing reports and desktop/mobile
`merchant-orders-<width>.png` and `merchant-delivered-<width>.png` screenshots.
Earlier failed-attempt screenshots are superseded by the passing report.
Screenshots/build output/temporary databases are not staged or committed.

## Limits

No student history/cancellation integration, courier accounts, notifications,
maps, ETAs, payment collection, operational policy changes or deployment.
Delivered is a recorded staff handoff attestation, not independent delivery or
cash verification. Operational destinations/fees are not seeded and verification
approval remains disabled by default. Production HTTPS/cookies are unverified;
retention/privacy procedures remain undecided.

Decision drafts and uncertainty recovery are memory-only. An unchanged read
version does not prove an uncertain request failed, so the action stays reserved.
Leaving/reloading loses the draft; read current history before deciding again.
Version checks still prevent stale overwrites. Writes serialize per restaurant
through the existing access helper; larger-scale throughput is unverified.
