import express from 'express';
import { ApiError } from '../auth/errors.js';
import { uuid } from '../auth/validation.js';
import { trustedOrigins } from '../auth/http.js';

const restaurantColumns = `r.id,r.name,r.location,r.opening_hours,r.cuisine_type,
  ARRAY(SELECT rc.campus_id FROM public.restaurant_campuses rc WHERE rc.restaurant_id=r.id ORDER BY rc.campus_id) AS campus_ids`;
export const publicRestaurantDto = (row) => ({ id: row.id, name: row.name, location: row.location ?? '',
  openingHours: row.opening_hours ?? '', cuisineType: row.cuisine_type ?? '', campusIds: row.campus_ids });
export const publicMenuDto = (row) => ({ id: row.id, name: row.name, description: row.description,
  priceMinor: row.price_minor, image: row.image_url, isAvailable: row.is_available });
const campusQuery = (query) => {
  if (Object.keys(query).some(key => key !== 'campus') || typeof query.campus !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(query.campus) || query.campus.length > 80) {
    throw new ApiError(400, 'INVALID_CAMPUS_QUERY', 'Supply one supported campus query parameter.');
  }
  return query.campus;
};
const missingRestaurant = () => new ApiError(404, 'RESTAURANT_NOT_FOUND', 'This restaurant is not available for public browsing.');
async function publicRead(pool, operation) {
  const client = await pool.connect();
  try {
    // Approval, coverage and items must describe the same database snapshot.
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const result = await operation(client); await client.query('COMMIT'); return result;
  } catch (error) { await client.query('ROLLBACK'); throw error; }
  finally { client.release(); }
}
async function campusExists(client, campusId) {
  const { rows: [campus] } = await client.query('SELECT id,name FROM public.campuses WHERE id=$1', [campusId]);
  if (!campus) throw new ApiError(404, 'CAMPUS_NOT_FOUND', 'This campus is not configured for browsing.');
  return campus;
}
export function createPublicCatalogRouter({ pool, config }) {
  const router = express.Router();
  // Public reads never load/touch a session and never return private DTOs.
  router.use(trustedOrigins(config, ['GET']));
  router.get('/campuses', async (req, res) => {
    if (Object.keys(req.query).length) throw new ApiError(400, 'INVALID_QUERY', 'This campus list does not accept query parameters.');
    const { rows } = await pool.query('SELECT id,name FROM public.campuses ORDER BY id');
    res.json({ campuses: rows });
  });
  router.get('/restaurants', async (req, res) => {
    const campusId = campusQuery(req.query);
    const restaurants = await publicRead(pool, async client => {
      await campusExists(client, campusId);
      const { rows } = await client.query(`SELECT ${restaurantColumns} FROM public.restaurants r
        WHERE r.approval_status='approved' AND EXISTS(SELECT 1 FROM public.restaurant_campuses rc WHERE rc.restaurant_id=r.id AND rc.campus_id=$1)
        ORDER BY lower(r.name),r.id`, [campusId]);
      return rows.map(publicRestaurantDto);
    });
    res.json({ campusId, restaurants });
  });
  router.get('/restaurants/:restaurantId/menu', async (req, res) => {
    const campusId = campusQuery(req.query), restaurantId = req.params.restaurantId;
    if (!uuid(restaurantId)) throw missingRestaurant();
    const result = await publicRead(pool, async client => {
      await campusExists(client, campusId);
      const { rows: [row] } = await client.query(`SELECT ${restaurantColumns} FROM public.restaurants r WHERE r.id=$1 AND r.approval_status='approved'`, [restaurantId]);
      if (!row) throw missingRestaurant();
      if (!row.campus_ids.includes(campusId)) throw new ApiError(409, 'CAMPUS_NOT_SERVED', 'This restaurant does not serve the selected campus. Return to campus browsing.');
      const { rows } = await client.query(`SELECT id,name,description,price_minor,image_url,is_available FROM public.restaurant_menu_items
        WHERE restaurant_id=$1 AND archived_at IS NULL ORDER BY created_at,id`, [restaurantId]);
      return { campusId, restaurant: publicRestaurantDto(row), items: rows.map(publicMenuDto) };
    });
    res.json(result);
  });
  router.use((_req, res) => res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Public read route not found.' } }));
  return router;
}
