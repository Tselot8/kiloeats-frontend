# Frontend access boundary to the local backend

Milestone 15 implements the [backend authentication/session contract](authentication.md).
This mapping does **not** connect it to the frontend, which stays guest-only in
normal operation. No frontend URL, login behavior, fixture, legacy merchant
request or demo state changes. A later adapter must align inputs and identity states.

| Existing boundary | Foundation / future server responsibility |
| --- | --- |
| `src/utils/identity.js`: loading / unavailable | Adapter transport states, not database roles. Backend identity failures return errors; a future frontend adapter must fail closed. |
| Guest | No user record or trusted browser role. Public browsing/cart remain usable. |
| `user.id`, `user.name`, `user.email` | `users.id` (UUID), `display_name`, `email`. Frontend demo IDs are synthetic; no implicit migration of fixture IDs or accounts. |
| Student `user.campusId` | One `student_profiles.campus_id` referencing the same four IDs as `src/utils/studentBrowsing.js`. |
| Student `verification.status` | Independent `student_profiles.verification_status`: not-submitted / pending / verified / rejected. `users.email_verified_at` records a different fact. |
| Student rejection reason / resubmission history | Not stored yet. Later review/evidence schema must record attempts/decisions and appropriate visibility after policy agreement. |
| Restaurant staff `restaurantId` | Server identity supplies this only for exactly one approved membership/restaurant. Zero or multiple require explicit future workspace handling. The reusable staff check validates a requested restaurant against current DB memberships; no management endpoints exist yet. |
| Admin | Active, locally provisioned `users.role = 'admin'` with a server role check. No public role selection, admin seed, bootstrap password or review API. |
| Campus service coverage | `restaurant_campuses` joins restaurants to agreed campuses; approval must also be checked before public discovery. |
| Verified demo checkout | Still an isolated in-memory simulation. Real order eligibility needs server session, active student, enrollment verification and authoritative catalog/quote checks. No order/payment tables are added here. |

`users.role` represents one primary platform role, matching the current frontend
union. Composite role foreign keys keep profile/membership types consistent.
Multiple restaurant memberships are representable, but the frontend currently
uses one restaurant workspace: later frontend integration must select and validate an
explicit membership, rather than silently choosing the first restaurant.
Restaurant approval does not approve staff; staff approval does not approve a
restaurant. Disabled seeded users grant no access. Database constraints provide
data integrity; they are not a substitute for authorization or authentication.

The legacy Render API's flat profile reads, nested writes, whole-menu updates,
deletion limitations and `Order Ready` to `Done` mapping stay unchanged. The new
backend has `/health`, `/ready` and documented `/auth` endpoints; changing `VITE_API_BASE_URL` to it would
not supply the legacy merchant API. Its PostgreSQL tables are separate from all
frontend fixtures and from the remote service.

## Later backend milestones (not implemented)

1. Backend authentication/session foundations are implemented in Milestone 15.
   Frontend integration, production TLS/proxy/cookie topology, distributed abuse
   controls, audited production provisioning and business-endpoint authorization
   are still separate work. The current frontend signup includes a phone field
   and different validation; its adapter must deliberately align with the new
   narrower backend contract before any connection.
2. Verification and access review: persistent review attempts/decisions, private
   evidence storage/access, rejection/resubmission, restaurant approval and
   restaurant-specific staff assignment. Set accepted evidence, enrollment checks,
   email-domain policy if any, retention/deletion, appeals and review expiry
   before implementing them. Email ownership alone is not enrollment.
3. Approved restaurant discovery and owned menu/profile/order management with
   explicit response contracts and versioned writes; migrate away from demo and
   legacy adapters deliberately, with no accidental live writes.
4. Student ordering: authoritative catalog and quotes, agreed drop-offs/distance
   bands (fees below 100 ETB), durable idempotency/receipts, scoped history and
   atomic Pending-only cancellation. Preserve readiness versus delivery meaning.

These are sequencing proposals, not new endpoints or policy decisions. Operational
delivery, privacy, account provisioning and verification rules still need agreement.
