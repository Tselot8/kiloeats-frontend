import { approvedRestaurants, profileOwnerKey } from './restaurantProfileState.js';
import { menuDraft, menuDraftFields, validateMenuDraft } from '../../shared/restaurantMenu.js';
export { profileOwnerKey as menuOwnerKey } from './restaurantProfileState.js';
const initial = () => ({ owner: null, restaurants: [], selected: '', items: [], phase: 'idle', dialog: null, draft: null, base: null,
  operationKey: null, attempted: false, saving: false, blocked: false, review: null, reviewing: false, error: '', success: '', linkedId: '', suspended: false });
export const menuFailure = (error) => error?.uncertain ? 'The outcome is uncertain. No write was repeated. Use the read-only check before deciding what to do next.'
  : error?.code === 'OPERATION_KEY_REUSED' ? 'This creation key already belongs to different fields. Check its committed result; do not create another item automatically.'
    : error?.status === 409 ? 'This item changed or was archived. Your draft is kept. Load its current state and review before another write.'
      : error?.status === 401 ? 'Your session is no longer authenticated. Check your identity before continuing.'
        : error?.status === 403 ? 'Access was denied. Your membership, restaurant approval or security token may have changed. No write was repeated.'
          : error?.status === 404 ? 'No committed item or creation was found at this read. An earlier request may still arrive. Keep checking; do not repeat an uncertain creation.'
            : error?.status === 400 ? 'The menu fields were rejected. Check the field limits and ETB price. Your input is kept.'
              : 'The menu service is unavailable or returned invalid data. Existing items and your draft are kept.';
const putItem = (items, item) => item.archived ? items.filter((entry) => entry.id !== item.id)
  : items.some((entry) => entry.id === item.id) ? items.map((entry) => entry.id === item.id ? item : entry) : [...items, item];

// Provider-owned, memory-only controller: route changes do not lose an uncertain
// creation key. Confirmed identity/permission changes clear all staff data.
export function createRestaurantMenuState(client, { onAccessError = () => {}, newKey = () => crypto.randomUUID() } = {}) {
  let state = initial(), generation = 0, request = null, paused = true, entered = false;
  const listeners = new Set();
  const set = (changes) => { state = { ...state, ...changes }; for (const listener of listeners) listener(); };
  const active = (owner) => !paused && owner !== null && owner === state.owner;
  const reset = () => { generation++; request?.abort(); state = initial(); };
  const failure = (error) => { if ([401, 403].includes(error?.status)) void onAccessError(); };
  const read = async (reviewing = false) => {
    if (paused || !state.selected || state.saving || (state.dialog && !reviewing) || (reviewing && !state.dialog)) return;
    request?.abort(); const current = new AbortController(); request = current;
    const ownGeneration = generation, selected = state.selected;
    set(reviewing ? { reviewing: true, error: '' } : { phase: 'loading', error: '', success: '' });
    try {
      const result = reviewing ? state.dialog === 'create' ? await client.reconcile(selected, state.operationKey, { signal: current.signal })
        : await client.read(selected, state.base.id, { signal: current.signal }) : await client.list(selected, { signal: current.signal });
      if (current.signal.aborted || ownGeneration !== generation) return;
      set(reviewing ? { review: result, reviewing: false } : { items: result, phase: 'ready' });
    } catch (error) {
      if (current.signal.aborted || ownGeneration !== generation) return;
      set({ error: menuFailure(error), ...(reviewing ? { reviewing: false } : { phase: 'error' }) }); failure(error);
    }
  };
  const close = () => set({ dialog: null, draft: null, base: null, operationKey: null, attempted: false, blocked: false, review: null, reviewing: false, error: '', suspended: false });
  const api = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); }, getSnapshot: () => state,
    identify(identity) {
      if (identity?.status !== 'ready') { paused = true; return; }
      const owner = profileOwnerKey(identity); paused = owner === null;
      if (owner !== state.owner) {
        reset(); const restaurants = approvedRestaurants(identity);
        set({ owner, restaurants, selected: restaurants.length === 1 ? restaurants[0].restaurantId : '' });
        if (entered && owner && state.selected) void read();
      } else if (owner) { set({ restaurants: approvedRestaurants(identity) }); if (entered && state.selected && state.phase === 'idle') void read(); }
    },
    enter() { entered = true; if (state.phase === 'idle' && state.selected) void read(); },
    leave() { entered = false; },
    select(id, owner) {
      if (!active(owner) || state.dialog || state.saving || !state.restaurants.some((entry) => entry.restaurantId === id)) return;
      generation++; request?.abort(); set({ selected: id, items: [], phase: 'idle', error: '', success: '', linkedId: '' }); if (entered) void read();
    },
    reload: () => read(),
    open(kind, id, owner) {
      if (!active(owner) || !state.selected || state.phase !== 'ready' || state.dialog || state.saving) return;
      const base = state.items.find((entry) => entry.id === id);
      if (kind !== 'create' && (!base || base.archived)) return;
      let operationKey = null;
      try { if (kind === 'create') operationKey = newKey(); } catch { set({ error: 'A secure creation operation key is unavailable. No write was sent.' }); return; }
      request?.abort(); set({ dialog: kind, base: base || null, draft: kind === 'archive' ? null : menuDraft(base), operationKey,
        attempted: false, error: '', success: '', blocked: false, review: null, suspended: false, ...(kind === 'edit' ? { linkedId: id } : {}) });
    },
    edit(values, owner) {
      // After an uncertain creation, its payload and key must stay paired. A
      // read-only receipt lookup resolves it; no accidental different-payload retry.
      if (active(owner) && state.draft && !state.saving && !(state.dialog === 'create' && state.attempted)) set({ draft: { ...values } });
    },
    cancel(owner) { if (active(owner) && !state.saving) {
      if (state.dialog === 'create' && state.blocked) { set({ suspended: true }); return; }
      request?.abort(); close();
    } },
    resume(owner) { if (active(owner) && state.dialog === 'create' && state.suspended) set({ suspended: false }); },
    async save(owner) {
      if (!active(owner) || !state.dialog || state.saving || state.blocked || state.reviewing || (state.draft && Object.keys(validateMenuDraft(state.draft)).length)) return;
      request?.abort(); const current = new AbortController(); request = current;
      const ownGeneration = generation, kind = state.dialog, base = state.base, fields = state.draft && menuDraftFields(state.draft), selected = state.selected;
      set({ saving: true, error: '', success: '' });
      try {
        const result = kind === 'create' ? await client.create(selected, state.operationKey, fields, { signal: current.signal })
          : kind === 'edit' ? await client.save(base, fields, { signal: current.signal }) : await client.archive(base, { signal: current.signal });
        if (current.signal.aborted || ownGeneration !== generation) return;
        set({ items: putItem(state.items, result), phase: 'ready', saving: false }); close();
        set({ success: kind === 'create' ? `Added ${result.name}. Creation confirmed.` : kind === 'edit' ? `Saved ${result.name}. Changes confirmed.` : `Archived ${result.name}. It is no longer in the active menu.` });
      } catch (error) {
        if (current.signal.aborted || ownGeneration !== generation) return;
        const blocked = error?.uncertain === true || error?.status === 409;
        set({ saving: false, error: menuFailure(error), blocked, attempted: kind === 'create' && blocked }); failure(error);
      }
    },
    review: () => read(true),
    rebase(owner) {
      if (!active(owner) || !state.review || state.review.archived || state.dialog === 'create' || state.saving || state.reviewing) return;
      set({ base: state.review, items: putItem(state.items, state.review), review: null, blocked: false, error: '',
        success: 'Draft kept using the reviewed version. Check all fields, then explicitly save or archive again.' });
    },
    useCurrent(owner) {
      if (!active(owner) || !state.review || state.saving || state.reviewing) return;
      const item = state.review; set({ items: putItem(state.items, item), phase: 'ready' }); close();
      set({ success: `Showing the current confirmed state of ${item.name}${item.archived ? ' (archived)' : ''}. This read did not repeat a write.` });
    },
    dispose() { reset(); listeners.clear(); },
  };
  return api;
}
