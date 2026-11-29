# Frontend access boundary to future backend

This is a mapping note, **not an implemented session/API contract**.
The frontend stays guest-only in normal operation. No URL, login behavior,
fixture, legacy merchant request or demo state changes in Milestone 14.

| Existing boundary | Foundation / future server responsibility |
| --- | --- |
| `src/utils/identity.js`: loading / unavailable | Adapter transport states, not database roles. A future session read must fail closed rather than guessing identity. |
| Guest | No user record or trusted browser role. Public browsing/cart remain usable. |
| `user.id`, `user.name`, `user.email` | `users.id` (UUID), `display_name`, `email`. Frontend demo IDs are synthetic; no implicit migration of fixture IDs or accounts. |
| Student `user.campusId` | One `student_profiles.campus_id` referencing the same four IDs as `src/utils/studentBrowsing.js`. |
| Student `verification.status` | Independent `student_profiles.verification_status`: not-submitted / pending / verified / rejected. `users.email_verified_at` records a different fact. |
| Student rejection reason / resubmission history | Not stored yet. Later review/evidence schema must record attempts/decisions and appropriate visibility after policy agreement. |
| Restaurant staff `restaurantId` | Server must resolve a specific approved membership and approved restaurant for an active staff user; enforce that restaurant on every management request. Never trust a browser-supplied restaurant ID alone. |
| Admin | Active, platform-provisioned `users.role = 'admin'`; no public role selection, admin seed, bootstrap password or authorization middleware exists yet. |
| Campus service coverage | `restaurant_campuses` joins restaurants to agreed campuses; approval must also be checked before public discovery. |
| Verified demo checkout | Still an isolated in-memory simulation. Real order eligibility needs server session, active student, enrollment verification and authoritative catalog/quote checks. No order/payment tables are added here. |

`users.role` represents one primary platform role, matching the current frontend
union. Composite role foreign keys keep profile/membership types consistent.
Multiple restaurant memberships are representable, but the frontend currently
uses one restaurant workspace: later session design must select and validate an
explicit membership, rather than silently choosing the first restaurant.
Restaurant approval does not approve staff; staff approval does not approve a
restaurant. Disabled seeded users grant no access. Database constraints provide
data integrity; they are not a substitute for authorization or authentication.

The legacy Render API's flat profile reads, nested writes, whole-menu updates,
deletion limitations and `Order Ready` to `Done` mapping stay unchanged. The new
backend has only `/health` and `/ready`; changing `VITE_API_BASE_URL` to it would
not supply the legacy merchant API. Its PostgreSQL tables are separate from all
frontend fixtures and from the remote service.

## Later backend milestones (not implemented)

1. Authentication: student-only registration, password hashing with an agreed
   supported algorithm, session lifecycle and safe cookie/CSRF handling, session
   identity adapter, server-enforced roles/account status, restaurant ownership,
   and a controlled provisioning mechanism for staff/admin. No public owner/admin
   selection may grant privileges.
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
