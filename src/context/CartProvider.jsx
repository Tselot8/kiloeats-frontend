import { useEffect, useMemo, useReducer } from 'react';
import { DEMO_RESTAURANTS } from '../data/demoRestaurants.js';
import { cartReducer, cartTotals, loadCart, persistCart } from '../utils/cart.js';
import { CartContext } from './CartContext.js';
import { useIdentity } from './IdentityContext.js';
import BackendCartProvider from './BackendCartProvider.jsx';

const browserStorage = () => window.localStorage;

const DemoCartProvider = ({ children, getStorage = browserStorage, catalog = DEMO_RESTAURANTS }) => {
  const [state, dispatch] = useReducer((previous, action) => cartReducer(previous, action, catalog), null,
    () => ({ ...loadCart(getStorage, catalog), pending: null, feedback: '', error: '' }));

  useEffect(() => {
    if (state.readFailed || state.revision === 0) return;
    dispatch({ type: 'STORAGE', warning: persistCart(state.cart, getStorage) });
  }, [state.cart, state.revision, state.readFailed, getStorage]);

  const actions = useMemo(() => ({
    add: (selection) => dispatch({ type: 'ADD', selection }),
    setQuantity: (itemId, quantity) => dispatch({ type: 'QUANTITY', itemId, quantity }),
    remove: (itemId) => dispatch({ type: 'REMOVE', itemId }),
    requestClear: () => dispatch({ type: 'CLEAR' }),
    confirm: () => dispatch({ type: 'CONFIRM' }),
    cancel: () => dispatch({ type: 'CANCEL' }),
    recheck: () => dispatch({ type: 'RECHECK' }),
    reviewCatalog: (catalog, revision) => dispatch({ type: 'CHECKOUT_REVIEW', catalog, revision }),
    clearSubmittedCart: (cart, revision) => dispatch({ type: 'CHECKOUT_CONFIRMED', cart, revision }),
  }), []);
  const value = useMemo(() => ({ ...state, ...actions, source: 'demo', totals: cartTotals(state.cart) }), [state, actions]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
};

DemoCartProvider.propTypes = {
  children: (props) => props.children == null ? new Error('CartProvider requires content.') : null,
  getStorage: (props) => props.getStorage != null && typeof props.getStorage !== 'function' ? new Error('Cart storage requires a getter.') : null,
  catalog: (props) => props.catalog != null && !Array.isArray(props.catalog) ? new Error('Cart catalog must be an array.') : null,
};

const CartProvider = ({ children, getStorage = browserStorage, catalog }) => {
  const { isolated } = useIdentity();
  return isolated ? <DemoCartProvider getStorage={getStorage} catalog={catalog}>{children}</DemoCartProvider>
    : <BackendCartProvider getStorage={getStorage}>{children}</BackendCartProvider>;
};
CartProvider.propTypes = DemoCartProvider.propTypes;

export default CartProvider;
