import { PROFILE_KEYS, canonicalProfileFields, validateRestaurantProfile } from '../../shared/restaurantProfile.js';

export class RestaurantProfileError extends Error {
  constructor(code, { status = 0, uncertain = false } = {}) {
    super('The restaurant profile request could not be confirmed.'); this.code = code; this.status = status; this.uncertain = uncertain;
  }
}
export const restaurantUuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
export function parseBackendProfile(data, restaurantId) {
  const profile = data?.profile;
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) || profile.id !== restaurantId
    || !Number.isInteger(profile.version) || profile.version < 1 || profile.version > 2147483647
    || PROFILE_KEYS.some((key) => typeof profile[key] !== 'string') || !profile.name.trim()) throw new RestaurantProfileError('MALFORMED_RESPONSE');
  return { id: profile.id, version: profile.version, ...Object.fromEntries(PROFILE_KEYS.map((key) => [key, profile[key]])) };
}
export function createRestaurantProfileClient({ fetcher = (...args) => fetch(...args), timeoutMs = 10000 } = {}) {
  let writing = false;
  async function request(path, { method = 'GET', body, csrf, signal } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeoutMs);
    const mutation = method === 'PATCH';
    try {
      const response = await fetcher(path, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json', ...(mutation ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {}) },
        ...(mutation ? { body: JSON.stringify(body) } : {}) });
      if (!response.ok) {
        let code = 'HTTP_ERROR';
        try { const data = await response.json(); if (/^[A-Z_]{1,60}$/.test(data?.error?.code)) code = data.error.code; } catch { /* Never reflect service text. */ }
        throw new RestaurantProfileError(code, { status: response.status, uncertain: mutation && response.status >= 500 });
      }
      if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) throw new RestaurantProfileError('MALFORMED_RESPONSE', { uncertain: mutation });
      try { return await response.json(); } catch { throw new RestaurantProfileError('MALFORMED_RESPONSE', { uncertain: mutation }); }
    } catch (error) {
      if (error instanceof RestaurantProfileError) throw error;
      throw new RestaurantProfileError(controller.signal.aborted ? 'ABORTED' : 'NETWORK_ERROR', { uncertain: mutation });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  const path = (id) => {
    if (!restaurantUuid(id)) throw new RestaurantProfileError('INVALID_RESTAURANT');
    return `/api/restaurants/${id.toLowerCase()}/profile`;
  };
  return Object.freeze({
    async read(id, { signal } = {}) { return parseBackendProfile(await request(path(id), { signal }), id.toLowerCase()); },
    async save(original, values, { signal } = {}) {
      if (writing) throw new RestaurantProfileError('BUSY');
      const url = path(original?.id);
      if (!Number.isInteger(original.version) || original.version < 1 || original.version >= 2147483647
        || Object.keys(validateRestaurantProfile(values)).length) throw new RestaurantProfileError('INVALID_PROFILE');
      writing = true;
      try {
        const proof = await request('/auth/csrf', { signal });
        if (typeof proof?.csrfToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken)) throw new RestaurantProfileError('MALFORMED_RESPONSE');
        const fields = canonicalProfileFields(values);
        const data = await request(url, { method: 'PATCH', body: { version: original.version, ...fields }, csrf: proof.csrfToken, signal });
        let saved;
        try { saved = parseBackendProfile(data, original.id.toLowerCase()); }
        catch { throw new RestaurantProfileError('MALFORMED_RESPONSE', { uncertain: true }); }
        if (saved.version !== original.version + 1 || PROFILE_KEYS.some((key) => saved[key] !== fields[key])) throw new RestaurantProfileError('MALFORMED_RESPONSE', { uncertain: true });
        return saved;
      } finally { writing = false; }
    },
  });
}
export const RESTAURANT_PROFILE_CLIENT = createRestaurantProfileClient();
