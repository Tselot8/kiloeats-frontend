import express from 'express';
import { ApiError, forbidden } from '../auth/errors.js';
import { requireRestaurantStaff } from '../auth/access.js';
import { trustedOrigins, csrfProtection } from '../auth/http.js';
import { csrfMatches } from '../auth/sessions.js';
import { PROFILE_KEYS, canonicalProfileFields, validateRestaurantProfile } from '../../../shared/restaurantProfile.js';

const columns = 'id, name, email, location, opening_hours, cuisine_type, profile_version, approval_status';
export const profileDto = (row) => ({ id: row.id, version: row.profile_version, name: row.name,
  email: row.email ?? '', location: row.location ?? '', openingHours: row.opening_hours ?? '', cuisineType: row.cuisine_type ?? '' });

export function parseProfileUpdate(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some((key) => !['version', ...PROFILE_KEYS].includes(key))
    || !Number.isInteger(body.version) || body.version < 1 || body.version >= 2147483647
    || Object.keys(validateRestaurantProfile(body)).length) throw new ApiError(400, 'INVALID_PROFILE', 'Check the five required profile fields and version.');
  return { version: body.version, ...canonicalProfileFields(body) };
}

// Lock order matches login/account revocation/provisioning: user, session,
// restaurant, membership. Approval/ownership cannot change underneath a write.
async function withProfileAccess(pool, req, write, operation) {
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

export function createProfileRouter({ pool, auth, config }) {
  const router = express.Router();
  router.use(trustedOrigins(config, ['GET', 'PATCH']), auth.loadSession);
  const path = '/restaurants/:restaurantId/profile';
  router.get(path, requireRestaurantStaff(), async (req, res) => {
    const profile = await withProfileAccess(pool, req, false, async (_client, row) => profileDto(row));
    res.json({ profile });
  });
  router.patch(path, requireRestaurantStaff(), csrfProtection, async (req, res) => {
    if (!req.is('application/json')) throw new ApiError(415, 'JSON_REQUIRED', 'Send an application/json body.');
    const input = parseProfileUpdate(req.body);
    const profile = await withProfileAccess(pool, req, true, async (client, row) => {
      if (row.profile_version !== input.version) throw new ApiError(409, 'PROFILE_CONFLICT', 'This profile changed. Load the current profile and review your draft before saving again.');
      const { rows: [saved] } = await client.query(`UPDATE public.restaurants SET name = $2, email = $3, location = $4,
        opening_hours = $5, cuisine_type = $6
        WHERE id = $1 AND profile_version = $7 RETURNING ${columns}`,
      [row.id, input.name, input.email, input.location, input.openingHours, input.cuisineType, input.version]);
      if (!saved) throw new ApiError(409, 'PROFILE_CONFLICT', 'This profile changed. Review the current version.');
      return profileDto(saved);
    });
    res.json({ profile });
  });
  return router;
}
