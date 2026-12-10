import express from 'express';
import { ApiError } from '../auth/errors.js';
import { requireRestaurantStaff } from '../auth/access.js';
import { uuid } from '../auth/validation.js';
import { trustedOrigins, csrfProtection } from '../auth/http.js';
import { withRestaurantAccess } from './access.js';
import { MENU_FIELDS, canonicalMenuFields, validateRestaurantMenu } from '../../../shared/restaurantMenu.js';

const columns = 'id, restaurant_id, name, description, price_minor, image_url, is_available, archived_at, version';
export const menuDto = (row) => ({ id: row.id, restaurantId: row.restaurant_id, name: row.name, description: row.description,
  priceMinor: row.price_minor, image: row.image_url, isAvailable: row.is_available, archived: row.archived_at !== null, version: row.version });
const invalid = () => new ApiError(400, 'INVALID_MENU_ITEM', 'Check the menu fields, price and version or operation key.');
const conflict = () => new ApiError(409, 'MENU_CONFLICT', 'This item changed or was archived. Read its current state and review before making another write.');
export function parseMenuInput(body, kind) {
  const extra = kind === 'create' ? 'operationKey' : 'version';
  const fields = kind === 'archive' ? [] : MENU_FIELDS;
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => ![extra, ...fields].includes(key))) throw invalid();
  if (kind === 'create' ? !uuid(body.operationKey) : !Number.isInteger(body.version) || body.version < 1 || body.version >= 2147483647) throw invalid();
  if (kind !== 'archive' && Object.keys(validateRestaurantMenu(body)).length) throw invalid();
  return { [extra]: kind === 'create' ? body.operationKey.toLowerCase() : body.version, ...(kind === 'archive' ? {} : canonicalMenuFields(body)) };
}
function jsonRequired(req, _res, next) { next(req.is('application/json') ? undefined : new ApiError(415, 'JSON_REQUIRED', 'Send an application/json body.')); }
async function itemRow(client, restaurantId, itemId) {
  if (!uuid(itemId)) throw new ApiError(404, 'MENU_ITEM_NOT_FOUND', 'This item could not be found in the selected restaurant.');
  const { rows: [row] } = await client.query(`SELECT ${columns} FROM public.restaurant_menu_items WHERE restaurant_id = $1 AND id = $2`, [restaurantId, itemId]);
  if (!row) throw new ApiError(404, 'MENU_ITEM_NOT_FOUND', 'This item could not be found in the selected restaurant.');
  return row;
}
export function createMenuRouter({ pool, auth, config }) {
  const router = express.Router();
  // Only matching menu paths participate, so profile CORS/auth behavior stays unchanged.
  const root = '/restaurants/:restaurantId';
  const access = [trustedOrigins(config, ['GET', 'POST', 'PATCH']), auth.loadSession, requireRestaurantStaff()];
  router.options([`${root}/menu-items`, `${root}/menu-items/:itemId`, `${root}/menu-items/:itemId/archive`, `${root}/menu-operations/:operationKey`], trustedOrigins(config, ['GET', 'POST', 'PATCH']));
  router.get(`${root}/menu-items`, ...access, async (req, res) => {
    if (Object.keys(req.query).length) throw new ApiError(400, 'INVALID_QUERY', 'This menu list does not accept query parameters.');
    const items = await withRestaurantAccess(pool, req, false, async (client, restaurant) => {
      const { rows } = await client.query(`SELECT ${columns} FROM public.restaurant_menu_items WHERE restaurant_id = $1 AND archived_at IS NULL ORDER BY created_at, id`, [restaurant.id]);
      return rows.map(menuDto);
    });
    res.json({ items });
  });
  router.get(`${root}/menu-items/:itemId`, ...access, async (req, res) => {
    const item = await withRestaurantAccess(pool, req, false, async (client, restaurant) => menuDto(await itemRow(client, restaurant.id, req.params.itemId)));
    res.json({ item });
  });
  router.post(`${root}/menu-items`, ...access, csrfProtection, jsonRequired, async (req, res) => {
    const input = parseMenuInput(req.body, 'create');
    const payload = canonicalMenuFields(input);
    // Restaurant row lock serializes creates/updates. Operation receipt and item
    // commit together; the unique actor/restaurant/key remains a durable guard.
    const result = await withRestaurantAccess(pool, req, true, async (client, restaurant) => {
      const { rows: [prior] } = await client.query(`SELECT result, payload = $4::jsonb AS matches FROM public.restaurant_menu_creations
        WHERE actor_id = $1 AND restaurant_id = $2 AND operation_key = $3`, [req.auth.session.user_id, restaurant.id, input.operationKey, JSON.stringify(payload)]);
      if (prior) {
        if (!prior.matches) throw new ApiError(409, 'OPERATION_KEY_REUSED', 'This operation key was used with different fields. No new item was created.');
        return { item: prior.result, replay: true };
      }
      const { rows: [row] } = await client.query(`INSERT INTO public.restaurant_menu_items(restaurant_id,name,description,price_minor,image_url,is_available)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING ${columns}`, [restaurant.id, payload.name, payload.description, payload.priceMinor, payload.image, payload.isAvailable]);
      const item = menuDto(row);
      await client.query(`INSERT INTO public.restaurant_menu_creations(actor_id,restaurant_id,operation_key,payload,item_id,result)
        VALUES ($1,$2,$3,$4,$5,$6)`, [req.auth.session.user_id, restaurant.id, input.operationKey, JSON.stringify(payload), item.id, JSON.stringify(item)]);
      return { item, replay: false };
    });
    res.status(result.replay ? 200 : 201).json({ operationKey: input.operationKey, item: result.item });
  });
  router.get(`${root}/menu-operations/:operationKey`, ...access, async (req, res) => {
    if (!uuid(req.params.operationKey)) throw new ApiError(400, 'INVALID_OPERATION_KEY', 'Use a valid creation operation key.');
    const result = await withRestaurantAccess(pool, req, false, async (client, restaurant) => {
      const { rows: [operation] } = await client.query(`SELECT item_id FROM public.restaurant_menu_creations
        WHERE actor_id = $1 AND restaurant_id = $2 AND operation_key = $3`, [req.auth.session.user_id, restaurant.id, req.params.operationKey]);
      if (!operation) throw new ApiError(404, 'MENU_OPERATION_NOT_FOUND', 'No committed creation was found at this read. The original request may still arrive; do not repeat it automatically.');
      return menuDto(await itemRow(client, restaurant.id, operation.item_id));
    });
    // A reconciliation read reports current state, including subsequent edits/archive.
    res.json({ operationKey: req.params.operationKey.toLowerCase(), item: result });
  });
  for (const kind of ['edit', 'archive']) {
    const path = `${root}/menu-items/:itemId${kind === 'archive' ? '/archive' : ''}`;
    router[kind === 'archive' ? 'post' : 'patch'](path, ...access, csrfProtection, jsonRequired, async (req, res) => {
      const input = parseMenuInput(req.body, kind);
      const item = await withRestaurantAccess(pool, req, true, async (client, restaurant) => {
        const row = await itemRow(client, restaurant.id, req.params.itemId);
        if (row.version !== input.version || row.archived_at !== null) throw conflict();
        const query = kind === 'archive'
          ? `UPDATE public.restaurant_menu_items SET archived_at = clock_timestamp(), is_available = false WHERE restaurant_id = $1 AND id = $2 AND version = $3 RETURNING ${columns}`
          : `UPDATE public.restaurant_menu_items SET name = $4, description = $5, price_minor = $6, image_url = $7, is_available = $8 WHERE restaurant_id = $1 AND id = $2 AND version = $3 RETURNING ${columns}`;
        const { rows: [saved] } = await client.query(query, [restaurant.id, row.id, input.version,
          ...(kind === 'archive' ? [] : [input.name, input.description, input.priceMinor, input.image, input.isAvailable])]);
        if (!saved) throw conflict();
        return menuDto(saved);
      });
      res.json({ item });
    });
  }
  return router;
}
