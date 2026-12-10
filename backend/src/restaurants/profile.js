import express from 'express';
import { ApiError } from '../auth/errors.js';
import { requireRestaurantStaff } from '../auth/access.js';
import { trustedOrigins, csrfProtection } from '../auth/http.js';
import { withRestaurantAccess } from './access.js';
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

export function createProfileRouter({ pool, auth, config }) {
  const router = express.Router();
  router.use(trustedOrigins(config, ['GET', 'PATCH']), auth.loadSession);
  const path = '/restaurants/:restaurantId/profile';
  router.get(path, requireRestaurantStaff(), async (req, res) => {
    const profile = await withRestaurantAccess(pool, req, false, async (_client, row) => profileDto(row));
    res.json({ profile });
  });
  router.patch(path, requireRestaurantStaff(), csrfProtection, async (req, res) => {
    if (!req.is('application/json')) throw new ApiError(415, 'JSON_REQUIRED', 'Send an application/json body.');
    const input = parseProfileUpdate(req.body);
    const profile = await withRestaurantAccess(pool, req, true, async (client, row) => {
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
