import { cartTotals, CART_STORAGE_KEY as DEMO_CART_STORAGE_KEY, formatETB, parseQuantity } from './cart.js';
import { findCampus } from './studentBrowsing.js';
import { restaurantUuid } from './restaurantProfileClient.js';
import { publicCatalogFailure } from './publicBrowsing.js';
export const BACKEND_CART_STORAGE_KEY = 'kiloeats.cart.v2';
const snapshot = cart => cart && ({ source: 'backend', schemaVersion: 2, restaurantId: cart.restaurantId, restaurantName: cart.restaurantName,
  campusId: cart.campusId, ...(restaurantUuid(cart.versionToken)?{versionToken:cart.versionToken}:{}), items: cart.items.map(({ itemId, name, unitPriceMinor, quantity }) => ({ itemId, name, unitPriceMinor, quantity })) });
const newVersion=()=>globalThis.crypto?.randomUUID?.()??null;
const contents=cart=>{const data=snapshot(cart);if(data)delete data.versionToken;return JSON.stringify(data);};
export function restoreBackendCart(raw) {
  if (raw === null) return null;
  const value = JSON.parse(raw);
  if (!value || value.source !== 'backend' || value.schemaVersion !== 2 || !restaurantUuid(value.restaurantId) || !findCampus(value.campusId)
    || typeof value.restaurantName !== 'string' || !value.restaurantName.trim() || value.restaurantName.length > 500 || value.versionToken!==undefined&&!restaurantUuid(value.versionToken) || !Array.isArray(value.items) || !value.items.length
    || value.items.some(item => !item || !restaurantUuid(item.itemId) || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 500
      || !Number.isInteger(item.unitPriceMinor) || item.unitPriceMinor < 0 || item.unitPriceMinor > 2147483647 || !Number.isSafeInteger(item.quantity) || item.quantity < 1)
    || new Set(value.items.map(item => item.itemId)).size !== value.items.length) throw new Error('Invalid saved backend cart');
  const cart = snapshot(value); cartTotals(cart); return cart;
}
export function reconcileBackendCart(cart, menu) {
  if (!cart) return { cart: null, notices: [] };
  if (cart.source !== 'backend' || cart.schemaVersion !== 2 || menu?.source !== 'backend' || menu.state !== 'ready'
    || menu.restaurant.id !== cart.restaurantId || menu.campus.id !== cart.campusId || !menu.restaurant.campusIds.includes(cart.campusId)) throw new Error('The catalog does not match this cart.');
  const notices = [], items = [];
  for (const line of cart.items) {
    const current = menu.items.find(item => item.id === line.itemId);
    if (!current) { notices.push(`${line.name} was removed because it is no longer on the current menu (it may have been archived).`); continue; }
    if (!current.available) { notices.push(`${current.name} was removed because it is unavailable.`); continue; }
    if (line.unitPriceMinor !== current.priceMinor) notices.push(`${current.name} changed from ${formatETB(line.unitPriceMinor)} to ${formatETB(current.priceMinor)} per item. Review the updated food subtotal.`);
    const item = { itemId: current.id, name: current.name, image: current.image, unitPriceMinor: current.priceMinor, quantity: line.quantity };
    try { cartTotals({ items: [...items, item] }); } catch { notices.push(`${current.name} was removed because its saved quantity exceeds the supported total.`); continue; }
    items.push(item);
  }
  return { cart: items.length ? { ...cart, restaurantName: menu.restaurant.name, items } : null, notices };
}
const unavailable = error => ['RESTAURANT_NOT_FOUND', 'CAMPUS_NOT_SERVED', 'CAMPUS_NOT_FOUND'].includes(error?.code);
export function createBackendCartState(service, getStorage) {
  let cart = null, readFailed = false, storageWarning = '', legacyPresent = false, notices = [];
  try { cart = restoreBackendCart(getStorage().getItem(BACKEND_CART_STORAGE_KEY)); }
  catch (error) {
    if (error instanceof SyntaxError || error.message === 'Invalid saved backend cart' || /supported cart|quantity|currency/.test(error.message)) notices = ['The saved cart was malformed or used another data source/schema and was not loaded. No IDs were migrated. A new cart will replace that saved value only after you choose to add food.'];
    else { readFailed = true; storageWarning = 'Saved cart storage could not be read. This tab will keep an in-memory cart without overwriting unreadable storage.'; }
  }
  if(cart&&!cart.versionToken)cart={...cart,versionToken:newVersion()};
  try { legacyPresent = getStorage().getItem(DEMO_CART_STORAGE_KEY) !== null; } catch { storageWarning ||= 'Old demo cart storage could not be checked. No saved demo data was changed.'; }
  let state = { source: 'backend', cart, context: cart ? { restaurantId: cart.restaurantId, campusId: cart.campusId } : null, revision: 0,
    phase: cart ? 'unvalidated' : 'ready', validated: !cart, pending: null, busy: false, notices, feedback: '', error: '', storageWarning, legacyPresent, readFailed };
  let generation = 0, controller = null;
  const listeners = new Set();
  const set = changes => { state = { ...state, ...changes }; for (const listener of listeners) listener(); };
  const persist = () => {
    if (state.readFailed) return;
    try {
      const storage = getStorage();
      if (state.cart) storage.setItem(BACKEND_CART_STORAGE_KEY, JSON.stringify(snapshot(state.cart))); else storage.removeItem(BACKEND_CART_STORAGE_KEY);
    } catch { set({ storageWarning: 'The current cart could not be saved. It stays in memory; refreshing may restore an older snapshot.' }); }
  };
  const commit = (cart, notices = [], feedback = '', readOnly = false) => {
    if(cart)cart={...cart,versionToken:readOnly&&contents(cart)===contents(state.cart)?state.cart?.versionToken||newVersion():newVersion()};
    set({ cart, context: cart ? { restaurantId: cart.restaurantId, campusId: cart.campusId } : state.context, revision: state.revision + 1,
      notices: [...new Set([...state.notices, ...notices])], pending: null, error: '', feedback }); persist();
  };
  const begin = () => { controller?.abort(); const current = new AbortController(); controller = current; return { current, ownGeneration: ++generation }; };
  const currentRequest = (current, ownGeneration) => !current.signal.aborted && ownGeneration === generation;
  const readMenu = (restaurantId, campusId, signal) => service.getRestaurantMenu(restaurantId, campusId, { signal });
  const selectedLine = (menu, selection) => {
    if (menu?.source !== 'backend' || menu.state !== 'ready' || menu.restaurant.id !== selection.restaurantId || menu.campus.id !== selection.campusId) throw new Error('This menu is not confirmed for the selected restaurant and campus.');
    const item = menu.items.find(entry => entry.id === selection.itemId);
    if (!item || !item.available) throw new Error('This food is unavailable and was not added.');
    return { itemId: item.id, name: item.name, image: item.image, unitPriceMinor: item.priceMinor, quantity: parseQuantity(selection.quantity ?? 1) };
  };
  const add = async (selection, replace = false) => {
    if (state.busy || (state.pending && !replace)) return;
    const { current, ownGeneration } = begin(); set({ busy: true, error: '', feedback: '' });
    try {
      const menu = await readMenu(selection.restaurantId, selection.campusId, current.signal);
      if (!currentRequest(current, ownGeneration)) return;
      const item = selectedLine(menu, selection);
      if (state.cart && (state.cart.restaurantId !== selection.restaurantId || state.cart.campusId !== selection.campusId) && !replace) {
        set({ busy: false, pending: { kind: 'replace', selection, restaurantName: menu.restaurant.name, itemName: item.name } }); return;
      }
      const checked = !replace && state.cart ? reconcileBackendCart(state.cart, menu) : { cart: null, notices: [] };
      const base = checked.cart || { source: 'backend', schemaVersion: 2, restaurantId: menu.restaurant.id, restaurantName: menu.restaurant.name, campusId: selection.campusId, items: [] };
      const previous = base.items.find(entry => entry.itemId === item.itemId), added = { ...item, quantity: item.quantity + (previous?.quantity || 0) };
      const next = { ...base, items: previous ? base.items.map(entry => entry.itemId === item.itemId ? added : entry) : [...base.items, added] }; cartTotals(next);
      set({ busy: false, phase: 'ready', validated: true }); commit(next, checked.notices, `Added ${item.name} to your cart. No order was placed.`);
    } catch (error) {
      if (!currentRequest(current, ownGeneration)) return;
      // Failure to load a different restaurant must never erase the original cart.
      set({ busy: false, error: error?.code ? publicCatalogFailure(error) : error.message,
        ...(state.cart && state.cart.restaurantId === selection.restaurantId && state.cart.campusId === selection.campusId ? { validated: false, phase: 'error' } : {}) });
    }
  };
  const api = {
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); }, getSnapshot: () => state,
    add: selection => add(selection),
    async recheck() {
      if (state.busy || state.pending || !state.cart) return;
      const { current, ownGeneration } = begin(), original = state.cart;
      set({ busy: true, phase: 'loading', validated: false, error: '', feedback: '' });
      try {
        const menu = await readMenu(original.restaurantId, original.campusId, current.signal);
        if (!currentRequest(current, ownGeneration)) return;
        const checked = reconcileBackendCart(original, menu);
        set({ busy: false, phase: 'ready', validated: true }); commit(checked.cart, checked.notices, 'Cart checked against the current menu.', true);
      } catch (error) {
        if (!currentRequest(current, ownGeneration)) return;
        if (unavailable(error)) {
          set({ busy: false, phase: 'ready', validated: true }); commit(null, ['The saved restaurant is no longer approved/available for this campus. Its cart items were removed after a confirmed catalog response.']);
        } else set({ busy: false, phase: 'error', validated: false, error: publicCatalogFailure(error) });
      }
    },
    setQuantity(itemId, value) {
      if (state.busy || state.pending || !state.cart) return;
      try {
        const quantity = parseQuantity(value), next = { ...state.cart, items: state.cart.items.map(item => item.itemId === itemId ? { ...item, quantity } : item) }; cartTotals(next);
        commit(next, [], 'Cart quantity updated. Food subtotal recalculated.');
      } catch (error) { set({ error: error.message }); }
    },
    remove(itemId) {
      if (state.busy || state.pending || !state.cart) return;
      const items = state.cart.items.filter(item => item.itemId !== itemId);
      commit(items.length ? { ...state.cart, items } : null, [], 'Item removed from your cart.');
    },
    requestClear() { if (state.cart && !state.pending && !state.busy) set({ pending: { kind: 'clear' }, error: '' }); },
    requestLegacyClear() { if (state.legacyPresent && !state.pending && !state.busy) set({ pending: { kind: 'legacy-clear' }, error: '' }); },
    confirm() {
      if (!state.pending || state.busy) return;
      if (state.pending.kind === 'replace') return add(state.pending.selection, true);
      if (state.pending.kind === 'legacy-clear') {
        try { getStorage().removeItem(DEMO_CART_STORAGE_KEY); set({ legacyPresent: false, pending: null, error: '', feedback: 'Old demo cart discarded. Backend cart unchanged.' }); }
        catch { set({ error: 'The old demo cart could not be removed from storage. It has not been migrated.' }); }
      } else commit(null, [], 'Cart cleared.');
    },
    cancel() { if (state.pending && !state.busy) set({ pending: null, error: '', feedback: 'Kept your existing cart.' }); },
    reviewCatalog() { set({ error: 'Demo checkout cannot change a backend catalog cart.' }); },
    clearSubmittedCart() { set({ error: 'Demo orders cannot clear a backend catalog cart.' }); },
    clearBackendSubmittedCart(versionToken) {
      if(!restaurantUuid(versionToken)||!state.cart||state.cart.versionToken!==versionToken||state.busy||state.pending)return {cleared:false,message:'A newer or in-progress cart was kept.'};
      try{const saved=getStorage().getItem(BACKEND_CART_STORAGE_KEY);if(saved!==null&&restoreBackendCart(saved)?.versionToken!==versionToken)return {cleared:false,message:'A different saved cart version was kept. Reload the cart to review it.'};}
      catch{return {cleared:false,message:'The saved cart version could not be checked, so the cart was kept.'};}
      generation++;controller?.abort();commit(null,[],'Submitted cart cleared after the order was confirmed.');return {cleared:true,message:state.storageWarning?'Submitted items cleared in this tab. Storage could not be updated; an older saved cart may reappear.':'Submitted cart cleared. Any later cart changes are preserved.'};
    },
    dispose() { generation++; controller?.abort(); state = { ...state, busy: false, phase: state.cart ? 'unvalidated' : 'ready', validated: !state.cart }; listeners.clear(); },
  };
  return api;
}
