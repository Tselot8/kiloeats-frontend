# Milestone 23 completion and verification

Milestone 22 was published on `main` as
`363b310b651506d6f0aeba4275f55eb0d2ea6b40`:
`feat(delivery): persist destinations and expiring student quotes`.
Normal push succeeded; remote `refs/heads/main` matched the local hash.
Milestone 23 remains uncommitted. Previous visual refinement is also still local;
the four unused image candidates remain untracked. No deployment was performed.

## Implemented

- Migration 009: durable owned orders, item/destination/price snapshots, initial
  Pending history and atomic student-scoped submission-operation records.
- Current session, active-account, verified-student, CSRF and ownership checks.
  Transactional context/menu locks, final expiry check, one order per quote,
  same-key idempotency and payload-conflict rejection.
- POST `/api/student/orders`, owned GET `/api/student/orders/:reference`, and
  read-only GET `/api/student/order-submissions/:operationKey`.
- Real `/checkout` submission, private `/checkout/receipt/:reference` and
  `/checkout/recovery`. Recipient/contact/instructions remain in memory until
  submission; browser recovery stores only opaque identifiers in sessionStorage.
- Retained drafts after confirmed failure, no automatic mutation retries,
  read-only uncertain recovery across refresh, version-aware cart clearing,
  explicit storage-cleanup failure/recovery, and honest cash-on-delivery receipts.
- Existing design, demo checkout/history, role gates and merchant/admin services
  preserved. Readiness notices and setup/contracts updated.

See [the API and recovery contract](../backend/docs/student-order-submission.md).
Apply migrations before starting the backend. No new dependency is required.

## Checks completed on December 16, 2026

- `npm run build`, `npm run lint`, `npm test` and `git diff --check`: pass.
  Frontend regression suite: **306 passing tests**.
- `npm --prefix backend test`: pass, including **37 unit tests** and nine
  guarded disposable PostgreSQL clusters. The order database suite was then
  rerun with two additional concurrency cases: **all 10 order scenarios pass**.
  Combined current PostgreSQL coverage is 116 leaf checks; outer test containers
  are not counted as separate checks.
- Backend cases cover authentication/CSRF/ownership, verification revocation,
  strict input, concurrent same/different operation keys, payload conflict,
  quote expiry and changing context/catalog/configuration, rollback at each
  insert stage, private reads, and actual Node restart persistence.
- Race tests verify both sides: updates committed ahead invalidate the quote;
  submission holds locks until its accepted snapshot commits. Expiry is checked
  again after waiting for menu locks.
- All eight isolated full-stack browser suites pass: authentication, profile,
  menu, browsing/cart, admin, verification, delivery, and order submission.
- Checkout/receipt checks at **360, 390, 768 and 1440px** cover guest login
  recovery, quote review, field errors/focus, retained confirmed failures,
  duplicate prevention, normal confirmation, lost-response refresh/reconciliation,
  owned receipt reload, newer-cart preservation, restricted storage cleanup,
  keyboard activation and overflow. No rendering errors or external requests
  were recorded. Existing suites retain their dialog/role/workflow checks.
- Production scan found no operational harness files, selected fixture markers,
  test credentials, database URLs or private-key patterns. All writes and account
  provisioning during verification used synthetic disposable local data.

An older menu test depended on which edit/archive won a race; it now creates an
independent fixture before checking creation-receipt persistence. Auth browser
identity-expiry/revocation checks use deliberate page reloads, avoiding a race
where background identity refresh legitimately removed the button before a click.
Obsolete pre-submission readiness assertions were updated; behavioral ownership,
denial, persistence and mutation checks remain.

## Saved local evidence

Logs, source hashes, production scan, JSON browser reports and desktop/mobile
screenshots are in:

`C:/Users/tselo/AppData/Local/Temp/kiloeats-m23-1797428210661/`

Current checkout screenshots/reports are in its `order-submission/` directory.
`checkout-<width>.png` shows retained input after a simulated confirmed rejection;
`receipt-<width>.png` shows the confirmed durable receipt. Older failed-attempt
artifacts at the top level are superseded by the passing suite subdirectories.
No screenshots, temporary clusters or generated build output are staged.

## Remaining limits

No merchant processing, real student history integration, cancellation, payment
collection, notifications or deployment is added. Receipts begin Pending; no
delivery completion is claimed. No operational destinations/fees are seeded and
verification approval remains disabled by default. Production HTTPS/cookie
behavior is unverified. Retention/deletion/support-access policies remain open.
Unresolved writes stay reserved rather than being automatically retried; losing
sessionStorage and the private receipt link currently lacks history-based recovery.
