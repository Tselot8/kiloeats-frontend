import { ApiError, forbidden } from '../auth/errors.js';
import { csrfMatches } from '../auth/sessions.js';
const columns = 'id, name, email, location, opening_hours, cuisine_type, profile_version, approval_status';

// Lock order matches login/account revocation/provisioning: user, session,
// restaurant, membership. Approval/ownership cannot change underneath a write.
export async function withRestaurantAccess(pool, req, write, operation) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const userId = req.auth.session.user_id;
    const { rows: [user] } = await client.query('SELECT role, account_status FROM public.users WHERE id = $1 FOR SHARE', [userId]);
    if (!user || user.account_status !== 'active') throw new ApiError(401, 'LOGIN_REQUIRED', 'Sign in to continue.');
    if (user.role !== 'restaurant-staff') throw forbidden();
    const { rows: [session] } = await client.query(`SELECT csrf_token FROM public.sessions
      WHERE token_hash = $1 AND user_id = $2 AND idle_expires_at > clock_timestamp()
      AND absolute_expires_at > clock_timestamp() FOR SHARE`, [req.auth.session.token_hash, userId]);
    if (!session) throw new ApiError(401, 'LOGIN_REQUIRED', 'Sign in to continue.');
    if (write && !csrfMatches(session.csrf_token, req.get('X-CSRF-Token'))) throw new ApiError(403, 'CSRF_REJECTED', 'Refresh the CSRF token before trying again.');
    const { rows: [restaurant] } = await client.query(`SELECT ${columns} FROM public.restaurants WHERE id = $1 FOR ${write ? 'UPDATE' : 'SHARE'}`, [req.params.restaurantId]);
    const { rows: [membership] } = await client.query(`SELECT approval_status FROM public.restaurant_staff_memberships
      WHERE user_id = $1 AND restaurant_id = $2 FOR SHARE`, [userId, req.params.restaurantId]);
    if (!restaurant || restaurant.approval_status !== 'approved' || membership?.approval_status !== 'approved') throw forbidden();
    const result = await operation(client, restaurant);
    await client.query('COMMIT');
    return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
