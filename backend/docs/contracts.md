# Frontend access boundary to the local backend

Milestone 15 implements the [backend authentication/session contract](authentication.md).
Milestone 16 [connects frontend authentication and identity](../../docs/frontend-auth.md).
It does not connect the legacy merchant API or operational fixtures: real roles
reach unavailable-service screens for unfinished operations. Milestone 17 enables
the [owned profile API](restaurant-profiles.md); Milestone 18 adds
[individual menu operations](restaurant-menus.md). Both use explicit
restaurant selection and transactional membership checks.
Milestone 19 connects [public approved campus catalog reads](public-catalog.md)
and source/versioned cart reconciliation, independently of authenticated identity.
Milestone 20 connects [admin restaurant review and membership changes](admin-restaurant-access.md)
with current permissions, independent versions and transactional append-only audit.

| Existing boundary | Foundation / future server responsibility |
| --- | --- |
| `src/utils/identity.js`: loading / unavailable | Adapter transport states, not database roles. Backend identity failures return errors; a future frontend adapter must fail closed. |
| Guest | No user record or trusted browser role. Public PostgreSQL browsing/cart are usable without sessions. |
| `user.id`, `user.name`, `user.email` | `users.id` (UUID), `display_name`, `email`. Frontend demo IDs are synthetic; no implicit migration of fixture IDs or accounts. |
| Student `user.campusId` | One `student_profiles.campus_id` referencing the same four IDs as `src/utils/studentBrowsing.js`. |
| Student `verification.status` | Independent `student_profiles.verification_status`: not-submitted / pending / verified / rejected. `users.email_verified_at` records a different fact. |
| Student rejection reason / resubmission history | Milestone 21 stores linked attempts and append-only review decisions, with own-student visibility and admin-only review. Evidence remains unavailable; approval defaults disabled. |
| Restaurant staff `restaurantId` | Server identity supplies this only for exactly one approved membership/restaurant. Profile and Menu provide explicit selection for multiple memberships. Every profile/menu request checks current DB membership, session and restaurant approval. Orders now use explicit selection, current membership checks, scoped snapshots and versioned lifecycle transitions. |
| Admin | Active locally provisioned role, checked again in every restaurant-access transaction. Pending-only restaurant decisions and explicit membership changes are versioned/audited. No public role selection, admin seed, bootstrap password or public role assignment. Student review uses separate versioned endpoints and a disabled-by-default approval policy. |
| Campus service coverage | `restaurant_campuses` joins restaurants to agreed campuses. Public reads now require both approval and coverage and exclude archived foods; unavailable items remain labeled. |
| Verified demo checkout | Still an isolated in-memory simulation. Real order eligibility needs server session, active student, enrollment verification and authoritative catalog/quote checks. No order/payment tables are added here. |
| Backend delivery quotation | Milestone 22 adds configured active campus drop-offs/restaurant fees, canonical quote items, owner binding, configuration versions and 10-minute expiry. Quotes hold no recipient/contact fields. Milestone 23 adds separate private order snapshots and idempotent submission records; receipts are owned, with no history list or merchant integration. |

`users.role` represents one primary platform role, matching the current frontend
union. Composite role foreign keys keep profile/membership types consistent.
Multiple restaurant memberships are representable, but the frontend currently
uses explicit selection on Profile and Menu. Future operational screens must likewise
select and validate an explicit membership, rather than silently choosing the first restaurant.
Restaurant approval does not approve staff; staff approval does not approve a
restaurant. Disabled seeded users grant no access. Database constraints provide
data integrity; they are not a substitute for authorization or authentication.

The legacy Render API's flat profile reads, nested writes, whole-menu updates,
deletion limitations and `Order Ready` to `Done` mapping stay unchanged. The new
backend has `/health`, `/ready`, `/auth` and owned `/api/restaurants/:id/profile`,
`menu-items`, `menu-operations` and public `/api/public` catalog endpoints; changing `VITE_API_BASE_URL` to it would
not supply the legacy merchant API. Its PostgreSQL tables are separate from all
frontend fixtures and from the remote service.

## Later backend milestones (not implemented)

1. Backend authentication/session foundations are implemented in Milestone 15.
   Frontend authentication integration is implemented in Milestone 16. Production TLS/proxy/cookie topology, distributed abuse
   controls, audited production provisioning and business-endpoint authorization
   are still separate work. Signup fields and validation now match the narrower
   backend contract; Milestones 17 and 18 enable owned restaurant profiles and menus.
2. Persistent student verification attempts, rejection/resubmission and review history are implemented in Milestone 21; approval defaults disabled. Private
   evidence storage/access and an operational review policy remain future work. Restaurant decisions and
   staff membership administration are implemented separately in Milestone 20. Set accepted evidence, enrollment checks,
   email-domain policy if any, retention/deletion, appeals and review expiry
   before implementing them. Email ownership alone is not enrollment.
3. Owned incoming-order processing is implemented in Milestone 24, with explicit
   lifecycle transitions, versioned writes and private fulfillment data. Normal
   management no longer depends on the legacy merchant service.
4. Authoritative catalog, quotes, submission idempotency and durable receipts are
   implemented. Scoped student history and atomic Pending-only cancellation are
   future work. Operational drop-offs, distance policy and retention still need
   agreement; Ready continues to mean prepared, not delivered.

These are sequencing proposals, not new endpoints or policy decisions. Operational
delivery, privacy, account provisioning and verification rules still need agreement.

## Milestone 23 readiness

Backend verified-student quote submission and owned receipts are now enabled,
using migration 009 and the existing same-origin session/CSRF client arrangement.
See [submission contract](student-order-submission.md).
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
migration 010. See [restaurant order contract](restaurant-orders.md).

## Milestone 25 readiness

Active students now have paginated owned history and current detail/receipt reads,
plus CSRF-protected, versioned Pending-only cancellation. Verification loss does
not revoke access to existing orders/cancellation. Cancelled is distinct from
Declined; Ready remains prepared and Delivered never records payment collection.
Cancellation and merchant acceptance/decline share the order lock, so only one
competing transition commits. Apply migration 011. See the [student history contract](student-history.md).
No operational policy changes, payment controls or deployment are introduced.
