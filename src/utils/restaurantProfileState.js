import { canonicalProfileFields } from '../../shared/restaurantProfile.js';
export const approvedRestaurants = (identity) => (identity?.memberships || []).filter((entry) => entry.status === 'approved' && entry.restaurantStatus === 'approved');
export const profileOwnerKey = (identity) => identity?.status === 'ready' && identity.role === 'restaurant-staff'
  ? JSON.stringify([identity.user.id, identity.role, (identity.memberships || []).map(({ restaurantId, status, restaurantStatus }) => [restaurantId, status, restaurantStatus])
    .sort((left, right) => left[0].localeCompare(right[0]))]) : null;
const initial = () => ({ owner: null, restaurants: [], selected: '', profile: null, phase: 'idle', draft: null, base: null,
  saving: false, error: '', success: '', blocked: false, review: null, reviewing: false });
export const profileFailure = (error) => error?.uncertain ? 'The save outcome is uncertain. It was not repeated. Load the current profile for review before making another write.'
  : error?.status === 409 ? 'This profile changed while you were editing. Your draft is kept. Load the current profile and review it before saving again.'
    : error?.status === 404 ? 'The restaurant profile could not be found. Refresh to check its current availability.'
    : error?.status === 401 ? 'Your session is no longer authenticated. Check your identity before continuing.'
      : error?.status === 403 ? 'The request was denied. Your membership, restaurant approval or security token may have changed. No request was repeated.'
        : error?.status === 400 ? 'The profile was rejected. Check the five fields and their documented limits.'
          : 'The profile service is unavailable or returned an invalid response. Your draft is kept; no write is retried automatically.';

// Memory-only controller lives outside the access gate. A transient identity
// check hides the UI without destroying its draft. A confirmed actor/permission
// change clears it, and late requests cannot populate another actor's workspace.
export function createRestaurantProfileState(client, { onAccessError = () => {} } = {}) {
  let state = initial(), generation = 0, controller = null, paused = true;
  const listeners = new Set();
  const set = (changes) => { state = { ...state, ...changes }; for (const listener of listeners) listener(); };
  const active = (owner) => !paused && owner !== null && owner === state.owner;
  const read = async (reviewing = false) => {
    if (paused || !state.selected || state.saving || (state.draft && !reviewing)) return;
    controller?.abort(); const current = new AbortController(); controller = current;
    const ownGeneration = generation, selected = state.selected;
    set(reviewing ? { reviewing: true, error: '' } : { phase: 'loading', error: '', success: '' });
    try {
      const profile = await client.read(selected, { signal: current.signal });
      if (current.signal.aborted || generation !== ownGeneration) return;
      set(reviewing ? { review: profile, reviewing: false } : { profile, phase: 'ready' });
    } catch (error) {
      if (current.signal.aborted || generation !== ownGeneration) return;
      set({ error: profileFailure(error), ...(reviewing ? { reviewing: false } : { phase: error?.status === 404 ? 'missing' : 'error' }) });
      if ([401, 403].includes(error?.status)) void onAccessError();
    }
  };
  const reset = () => { generation++; controller?.abort(); state = initial(); };
  const api = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => state,
    identify(identity) {
      if (identity?.status !== 'ready') { paused = true; return; }
      const owner = profileOwnerKey(identity);
      paused = owner === null;
      if (owner !== state.owner) {
        reset(); const restaurants = approvedRestaurants(identity);
        set({ owner, restaurants, selected: restaurants.length === 1 ? restaurants[0].restaurantId : '' });
        if (owner && state.selected) void read();
      } else if (owner) { set({ restaurants: approvedRestaurants(identity) }); }
    },
    select(id, owner) {
      if (!active(owner) || state.draft || state.saving || !state.restaurants.some((entry) => entry.restaurantId === id)) return;
      generation++; controller?.abort(); set({ selected: id, profile: null, phase: 'idle', error: '', success: '', review: null }); void read();
    },
    reload: () => read(),
    open(owner) {
      if (!active(owner) || state.phase !== 'ready' || !state.profile || state.draft || state.saving) return;
      controller?.abort(); set({ base: state.profile, draft: canonicalProfileFields(state.profile), error: '', success: '', review: null, blocked: false });
    },
    edit(values, owner) { if (active(owner) && state.draft && !state.saving) set({ draft: { ...values } }); },
    cancel(owner) { if (active(owner) && !state.saving) { controller?.abort(); set({ draft: null, base: null, error: '', review: null, reviewing: false, blocked: false }); } },
    async save(owner) {
      if (!active(owner) || !state.draft || state.saving || state.blocked || state.reviewing) return;
      controller?.abort(); const current = new AbortController(); controller = current;
      const ownGeneration = generation, original = state.base, draft = state.draft;
      set({ saving: true, error: '', success: '' });
      try {
        const saved = await client.save(original, draft, { signal: current.signal });
        if (current.signal.aborted || ownGeneration !== generation) return;
        set({ profile: saved, phase: 'ready', draft: null, base: null, saving: false, review: null, success: 'Restaurant profile updated and confirmed.' });
      } catch (error) {
        if (current.signal.aborted || ownGeneration !== generation) return;
        set({ saving: false, error: profileFailure(error), blocked: error?.uncertain === true || error?.status === 409 });
        if ([401, 403].includes(error?.status)) void onAccessError();
      }
    },
    review: () => read(true),
    rebase(owner) {
      if (active(owner) && state.review && !state.saving && !state.reviewing) set({ base: state.review, profile: state.review, blocked: false, review: null,
        error: '', success: 'Draft kept with the reviewed version. Check every field, then choose Save changes to make a new request.' });
    },
    useCurrent(owner) {
      if (active(owner) && state.review && !state.saving && !state.reviewing) set({ profile: state.review, phase: 'ready', base: null, draft: null, review: null, blocked: false,
        error: '', success: 'Showing the profile confirmed by the latest read. No save was repeated.' });
    },
    dispose() { reset(); listeners.clear(); },
  };
  return api;
}
