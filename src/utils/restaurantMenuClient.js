import { MENU_FIELDS, canonicalMenuFields, validateRestaurantMenu } from '../../shared/restaurantMenu.js';
import { restaurantUuid } from './restaurantProfileClient.js';

export class RestaurantMenuError extends Error {
  constructor(code, { status = 0, uncertain = false } = {}) {
    super('The restaurant menu request could not be confirmed.'); this.code = code; this.status = status; this.uncertain = uncertain;
  }
}
export function parseBackendMenuItem(data, restaurantId, itemId) {
  const item = data?.item;
  if (!item || typeof item !== 'object' || Array.isArray(item) || !restaurantUuid(item.id) || (itemId && item.id !== itemId)
    || item.restaurantId !== restaurantId || typeof item.archived !== 'boolean' || (item.archived && item.isAvailable)
    || !Number.isInteger(item.version) || item.version < 1 || item.version > 2147483647
    || Object.keys(validateRestaurantMenu(item)).length || MENU_FIELDS.some((key) => item[key] !== canonicalMenuFields(item)[key])) throw new RestaurantMenuError('MALFORMED_RESPONSE');
  return { id: item.id, restaurantId: item.restaurantId, version: item.version, archived: item.archived, ...canonicalMenuFields(item) };
}
export function createRestaurantMenuClient({ fetcher = (...args) => fetch(...args), timeoutMs = 10000 } = {}) {
  const writing = new Set();
  const root = (id) => { if (!restaurantUuid(id)) throw new RestaurantMenuError('INVALID_RESTAURANT'); return `/api/restaurants/${id.toLowerCase()}`; };
  const itemPath = (id, itemId) => { if (!restaurantUuid(itemId)) throw new RestaurantMenuError('INVALID_ITEM'); return `${root(id)}/menu-items/${itemId}`; };
  async function request(path, { method = 'GET', body, csrf, signal, statuses = [200] } = {}) {
    const controller = new AbortController(), mutation = method !== 'GET';
    const abort = () => controller.abort(); signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeoutMs);
    try {
      const response = await fetcher(path, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json', ...(mutation ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {}) },
        ...(mutation ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) {
        let code = 'HTTP_ERROR';
        try { const data = await response.json(); if (/^[A-Z_]{1,60}$/.test(data?.error?.code)) code = data.error.code; } catch { /* Do not display arbitrary service bodies. */ }
        throw new RestaurantMenuError(code, { status: response.status, uncertain: mutation && response.status >= 500 });
      }
      if (!statuses.includes(response.status) || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) throw new RestaurantMenuError('MALFORMED_RESPONSE', { uncertain: mutation });
      try { return await response.json(); } catch { throw new RestaurantMenuError('MALFORMED_RESPONSE', { uncertain: mutation }); }
    } catch (error) {
      if (error instanceof RestaurantMenuError) throw error;
      throw new RestaurantMenuError(controller.signal.aborted ? 'ABORTED' : 'NETWORK_ERROR', { uncertain: mutation });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function mutate(id, url, body, signal, verify, statuses = [200]) {
    if (writing.has(id)) throw new RestaurantMenuError('BUSY'); writing.add(id);
    try {
      const proof = await request('/auth/csrf', { signal });
      if (typeof proof?.csrfToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken)) throw new RestaurantMenuError('MALFORMED_RESPONSE');
      const data = await request(url.path, { method: url.method, body, signal, csrf: proof.csrfToken, statuses });
      try { return verify(data); } catch { throw new RestaurantMenuError('MALFORMED_RESPONSE', { uncertain: true }); }
    } finally { writing.delete(id); }
  }
  const validate = (values) => { if (Object.keys(validateRestaurantMenu(values)).length) throw new RestaurantMenuError('INVALID_MENU_ITEM'); return canonicalMenuFields(values); };
  const version = (original) => { if (!Number.isInteger(original?.version) || original.version < 1 || original.version >= 2147483647 || original.archived) throw new RestaurantMenuError('INVALID_VERSION'); };
  return Object.freeze({
    async list(id, { signal } = {}) {
      const data = await request(`${root(id)}/menu-items`, { signal });
      if (!Array.isArray(data?.items)) throw new RestaurantMenuError('MALFORMED_RESPONSE');
      const items = data.items.map((item) => parseBackendMenuItem({ item }, id.toLowerCase()));
      if (items.some((item) => item.archived) || new Set(items.map((item) => item.id)).size !== items.length) throw new RestaurantMenuError('MALFORMED_RESPONSE');
      return items;
    },
    async read(id, itemId, { signal } = {}) { return parseBackendMenuItem(await request(itemPath(id, itemId), { signal }), id.toLowerCase(), itemId); },
    async reconcile(id, key, { signal } = {}) {
      if (!restaurantUuid(key)) throw new RestaurantMenuError('INVALID_OPERATION_KEY');
      const data = await request(`${root(id)}/menu-operations/${key}`, { signal });
      if (data.operationKey !== key) throw new RestaurantMenuError('MALFORMED_RESPONSE');
      return parseBackendMenuItem(data, id.toLowerCase());
    },
    async create(id, key, values, { signal } = {}) {
      const path = `${root(id)}/menu-items`, fields = validate(values);
      if (!restaurantUuid(key)) throw new RestaurantMenuError('INVALID_OPERATION_KEY');
      return mutate(id, { path, method: 'POST' }, { operationKey: key, ...fields }, signal, (data) => {
        const item = parseBackendMenuItem(data, id.toLowerCase());
        if (data.operationKey !== key || item.version !== 1 || item.archived || MENU_FIELDS.some((field) => item[field] !== fields[field])) throw new Error('Invalid creation receipt');
        return item;
      }, [200, 201]);
    },
    async save(original, values, { signal } = {}) {
      const path = itemPath(original?.restaurantId, original?.id), fields = validate(values); version(original);
      return mutate(original.restaurantId, { path, method: 'PATCH' }, { version: original.version, ...fields }, signal, (data) => {
        const item = parseBackendMenuItem(data, original.restaurantId, original.id);
        if (item.version !== original.version + 1 || item.archived || MENU_FIELDS.some((key) => item[key] !== fields[key])) throw new Error('Invalid save receipt'); return item;
      });
    },
    async archive(original, { signal } = {}) {
      const path = `${itemPath(original?.restaurantId, original?.id)}/archive`; version(original);
      return mutate(original.restaurantId, { path, method: 'POST' }, { version: original.version }, signal, (data) => {
        const item = parseBackendMenuItem(data, original.restaurantId, original.id);
        if (!item.archived || item.isAvailable || item.version !== original.version + 1) throw new Error('Invalid archival receipt'); return item;
      });
    },
  });
}
export const RESTAURANT_MENU_CLIENT = createRestaurantMenuClient();
