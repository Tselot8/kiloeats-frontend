import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { CartContext } from './CartContext.js';
import { createBackendCartState } from '../utils/backendCart.js';
import { publicBrowsing } from '../utils/publicBrowsing.js';
import { cartTotals } from '../utils/cart.js';
const BackendCartProvider = ({ children, getStorage }) => {
  const controller = useMemo(() => createBackendCartState(publicBrowsing, getStorage), [getStorage]);
  const state = useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
  useEffect(() => { void controller.recheck(); return () => controller.dispose(); }, [controller]);
  useEffect(() => {
    const check = () => { if (document.visibilityState !== 'hidden') void controller.recheck(); };
    window.addEventListener('focus', check); document.addEventListener('visibilitychange', check);
    return () => { window.removeEventListener('focus', check); document.removeEventListener('visibilitychange', check); };
  }, [controller]);
  const value = useMemo(() => ({ ...state, ...controller, totals: cartTotals(state.cart) }), [state, controller]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};
BackendCartProvider.propTypes = { children: () => null, getStorage: () => null };
export default BackendCartProvider;
