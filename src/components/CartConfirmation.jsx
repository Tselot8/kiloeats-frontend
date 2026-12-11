import { useEffect } from 'react';
import { useLocation, useMatch } from 'react-router-dom';
import { useCart } from '../context/CartContext.js';
import { findCampus } from '../utils/studentBrowsing.js';
import MenuDialog from './MenuDialog.jsx';

const CartConfirmation = () => {
  const { pending, cart, error, confirm, cancel, source, busy } = useCart();
  const demo = source === 'demo';
  const location = useLocation();
  const onCartPage = useMatch('/cart');
  // Browser back/forward can leave a modal's originating page. Close the
  // pending decision in that case without changing its existing cart.
  useEffect(() => { cancel(); }, [location.key, cancel]);
  if (!pending) return null;
  const replacing = pending.kind === 'replace';
  const legacy = pending.kind === 'legacy-clear';
  return (
    <MenuDialog title={legacy ? 'Discard old demo cart?' : replacing ? demo ? 'Replace your demo cart?' : 'Replace your cart?' : demo ? 'Clear your demo cart?' : 'Clear your cart?'} busy={Boolean(busy)} onDismiss={cancel} fallbackFocusSelector={onCartPage ? '#cart-title' : '.cart-link'}>
      <div className="cart-confirmation">
        {legacy ? <p>Discard the old saved demo cart? Its synthetic IDs will not be migrated. Your backend catalog cart will stay unchanged.</p> : replacing ? <>
          <p>Your cart is for <strong>{cart.restaurantName}</strong> at <strong>{findCampus(cart.campusId).name}</strong>.</p>
          <p>Replace all its items with <strong>{pending.itemName}</strong> from <strong>{pending.restaurantName}</strong> at <strong>{findCampus(pending.selection.campusId).name}</strong>?</p>
          <p>Each {demo ? 'demo ' : ''}cart can contain food from one restaurant and one campus.</p>
        </> : <p>Remove all items from this {demo ? 'demo ' : ''}cart? You can add them again from {demo ? 'the sample menu' : 'a current menu'}.</p>}
        {error && <p className="menu-feedback menu-feedback-error" role="alert">{error}</p>}
        <div className="menu-form-actions">
          <button className="button-secondary" type="button" data-initial-focus disabled={busy} onClick={cancel}>Keep existing cart</button>
          <button className="button-danger" type="button" disabled={busy} onClick={confirm}>{legacy ? 'Discard old demo cart' : replacing ? 'Replace cart and add item' : 'Clear cart'}</button>
        </div>
      </div>
    </MenuDialog>
  );
};

export default CartConfirmation;
