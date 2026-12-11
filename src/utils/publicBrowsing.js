import { CAMPUSES, findCampus } from './studentBrowsing.js';
import { restaurantUuid } from './restaurantProfileClient.js';
import { validMenuImage } from '../../shared/restaurantMenu.js';

export class PublicCatalogError extends Error {
  constructor(code, status = 0) { super('The public catalog could not be confirmed.'); this.code = code; this.status = status; }
}
const malformed = () => new PublicCatalogError('MALFORMED_RESPONSE');
export const publicCatalogFailure = (error) => error?.code === 'MALFORMED_RESPONSE' ? 'The catalog returned malformed data. No current availability or prices were confirmed.'
  : error?.code === 'CAMPUS_NOT_FOUND' ? 'This campus is not configured for browsing. Choose another supported campus.'
    : error?.code === 'CAMPUS_NOT_SERVED' ? 'This restaurant does not serve the selected campus. Return to restaurants for your campus.'
      : error?.code === 'RESTAURANT_NOT_FOUND' ? 'This restaurant is not available for public browsing. It may no longer be approved or this link may be out of date.'
        : error?.status === 503 ? 'The catalog service is unavailable. No current availability or prices were confirmed.'
          : error?.code === 'NETWORK_ERROR' || error?.code === 'ABORTED' ? 'The catalog could not be reached. Check your connection and try again.'
            : 'The catalog request failed. No current availability or prices were confirmed.';
const string = (value, max) => typeof value === 'string' && [...value].length <= max;
export function parsePublicCampuses(data) {
  if (!Array.isArray(data?.campuses) || data.campuses.some(entry => !entry || !findCampus(entry.id) || !string(entry.name, 120) || !entry.name.trim())
    || new Set(data.campuses.map(entry => entry.id)).size !== data.campuses.length) throw malformed();
  return data.campuses.map(({ id, name }) => ({ id, name }));
}
export function parsePublicRestaurant(entry, campusId) {
  if (!entry || !restaurantUuid(entry.id) || !string(entry.name, 120) || !entry.name.trim() || !string(entry.location, 300)
    || !string(entry.openingHours, 200) || !string(entry.cuisineType, 120) || !Array.isArray(entry.campusIds)
    || entry.campusIds.some(id => !findCampus(id)) || new Set(entry.campusIds).size !== entry.campusIds.length || !entry.campusIds.includes(campusId)) throw malformed();
  return { id: entry.id, name: entry.name, location: entry.location, openingHours: entry.openingHours, cuisineType: entry.cuisineType,
    campusIds: [...entry.campusIds], image: '', description: [entry.cuisineType, entry.location].filter(Boolean).join(' · ') };
}
export function parsePublicMenu(data, restaurantId, campusId) {
  if (!data || data.campusId !== campusId || data.restaurant?.id !== restaurantId || !Array.isArray(data.items)) throw malformed();
  const restaurant = parsePublicRestaurant(data.restaurant, campusId);
  const items = data.items.map(entry => {
    if (!entry || !restaurantUuid(entry.id) || !string(entry.name, 120) || !entry.name.trim() || !string(entry.description, 2000) || !entry.description.trim()
      || !Number.isInteger(entry.priceMinor) || entry.priceMinor < 0 || entry.priceMinor > 2147483647 || typeof entry.isAvailable !== 'boolean' || !validMenuImage(entry.image)) throw malformed();
    return { id: entry.id, name: entry.name, description: entry.description, priceMinor: entry.priceMinor, image: entry.image, available: entry.isAvailable };
  });
  if (new Set(items.map(item => item.id)).size !== items.length) throw malformed();
  return { source: 'backend', restaurant, campus: findCampus(campusId), state: 'ready', items };
}
export function createPublicBrowsingService({ fetcher = (...args) => fetch(...args), timeoutMs = 10000 } = {}) {
  async function read(path, { signal } = {}) {
    const controller = new AbortController(), abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true }); if (signal?.aborted) abort();
    const timer = setTimeout(abort, timeoutMs);
    try {
      const response = await fetcher(path, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal: controller.signal, headers: { Accept: 'application/json' } });
      if (!response.ok) {
        let code = 'HTTP_ERROR'; try { const data = await response.json(); if (/^[A-Z_]{1,60}$/.test(data?.error?.code)) code = data.error.code; } catch { /* Never display arbitrary backend error text. */ }
        throw new PublicCatalogError(code, response.status);
      }
      if (response.status !== 200 || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) throw malformed();
      try { return await response.json(); } catch (error) {
        if (error instanceof SyntaxError) throw malformed();
        throw new PublicCatalogError(controller.signal.aborted ? 'ABORTED' : 'NETWORK_ERROR');
      }
    } catch (error) {
      if (error instanceof PublicCatalogError) throw error;
      throw new PublicCatalogError(controller.signal.aborted ? 'ABORTED' : 'NETWORK_ERROR');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  const campus = id => { if (!findCampus(id)) throw new PublicCatalogError('INVALID_CAMPUS'); return encodeURIComponent(id); };
  return Object.freeze({ source: 'backend',
    async listCampuses(options) { return parsePublicCampuses(await read('/api/public/campuses', options)); },
    async listRestaurants(campusId, options) {
      const data = await read(`/api/public/restaurants?campus=${campus(campusId)}`, options);
      if (data?.campusId !== campusId || !Array.isArray(data.restaurants)) throw malformed();
      const restaurants = data.restaurants.map(entry => parsePublicRestaurant(entry, campusId));
      if (new Set(restaurants.map(entry => entry.id)).size !== restaurants.length) throw malformed(); return restaurants;
    },
    async getRestaurantMenu(id, campusId, options) {
      if (!campusId || !findCampus(campusId)) return { source: 'backend', restaurant: null, campus: null, state: campusId ? 'invalid-campus' : 'choose-campus', items: [] };
      if (!restaurantUuid(id)) throw new PublicCatalogError('RESTAURANT_NOT_FOUND', 404);
      id = id.toLowerCase();
      return parsePublicMenu(await read(`/api/public/restaurants/${id}/menu?campus=${campus(campusId)}`, options), id, campusId);
    },
    supportedCampuses: CAMPUSES,
  });
}
export const publicBrowsing = createPublicBrowsingService();
