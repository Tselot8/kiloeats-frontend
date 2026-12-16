import { useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useCart } from '../context/CartContext.js';
import { cartTotals, formatETB, parseQuantity } from '../utils/cart.js';
import { browsePath, findCampus, restaurantPath } from '../utils/studentBrowsing.js';
import { StudentDemoNotice } from './StudentBrowsingShared.jsx';
import FoodImage from './FoodImage.jsx';

const CartLine = ({ item, onRemove }) => {
  const { cart, setQuantity, busy } = useCart();
  const [draft, setDraft] = useState(String(item.quantity));
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const id = useId();
  useEffect(() => { setDraft(String(item.quantity)); setError(''); }, [item.quantity]);
  const submit = (event) => {
    event.preventDefault();
    try {
      const quantity = parseQuantity(draft);
      cartTotals({ items: cart.items.map((entry) => entry.itemId === item.itemId ? { ...entry, quantity } : entry) });
      setError(''); setQuantity(item.itemId, quantity);
    }
    catch (failure) { setError(failure.message); inputRef.current?.focus(); }
  };
  return (
    <article className="cart-line" aria-labelledby={`${id}-name`}>
      <FoodImage src={item.image} name={item.name} illustrationId={item.itemId} />
      <div className="cart-line-content">
        <h4 id={`${id}-name`}>{item.name}</h4><p className="cart-unit-price">{formatETB(item.unitPriceMinor)} each</p>
        <form className="cart-quantity-form" onSubmit={submit} noValidate>
          <div><label htmlFor={`${id}-quantity`}>Quantity</label><input ref={inputRef} id={`${id}-quantity`} name="quantity" type="number" min="1" step="1" inputMode="numeric" required value={draft} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined}
            onChange={(event) => { setDraft(event.target.value); setError(''); }} /></div>
          <button className="button-secondary" type="submit" disabled={busy} aria-label={`Update quantity for ${item.name}`}>Update quantity</button>
          {error && <p className="error-text" id={`${id}-error`} role="alert">{error}</p>}
        </form>
      </div>
      <div className="cart-line-end"><p><span>Line total</span><strong>{formatETB(item.unitPriceMinor * item.quantity)}</strong></p><button className="button-secondary" type="button" disabled={busy} aria-label={`Remove ${item.name} from cart`} onClick={() => onRemove(item.itemId)}>Remove</button></div>
    </article>
  );
};

CartLine.propTypes = {
  item: (props) => !props.item ? new Error('Cart line requires an item.') : null,
  onRemove: (props) => typeof props.onRemove !== 'function' ? new Error('Cart line requires a removal action.') : null,
};

const CartPage = () => {
  const { cart, context, totals, remove, requestClear, recheck, source, busy, validated, legacyPresent, requestLegacyClear } = useCart();
  const demo = source === 'demo';
  const [params] = useSearchParams();
  const headingRef = useRef(null);
  useEffect(() => { recheck(); }, [recheck]);
  const campusId = cart?.campusId || context?.campusId || params.get('campus');
  return (
    <section className="student-page cart-page" aria-labelledby="cart-title">
      <div className="student-menu-page-heading"><h2 ref={headingRef} id="cart-title" tabIndex={-1}>{demo ? 'Your demo cart' : 'Your cart'}</h2><Link className="button-link button-secondary" to={browsePath(campusId)}>Browse restaurants</Link></div>
      <StudentDemoNotice />
      {!demo && legacyPresent && <section className="menu-feedback" aria-labelledby="legacy-cart-title"><h3 id="legacy-cart-title">Saved demo cart kept separate</h3><p>An earlier demo cart is still saved. Its IDs and prices have not been migrated into the backend catalog. You can prepare a new cart without changing it, or discard it deliberately.</p><button type="button" className="button-secondary" disabled={busy} onClick={requestLegacyClear}>Discard old demo cart</button></section>}
      {!demo && cart && <div className="menu-state" role="status"><h3>{busy ? 'Checking current menu' : validated ? 'Cart checked against the current menu' : 'Cart not validated'}</h3><p>{validated ? 'These food prices were confirmed by the latest successful read. No order has been placed.' : 'Saved items and amounts are kept, but current prices, restaurant approval, campus coverage and availability are unconfirmed. These amounts are a saved snapshot.'}</p><button type="button" className="button-secondary" disabled={busy} onClick={recheck}>Recheck cart</button></div>}
      {!cart ? <div className="menu-state cart-empty"><h3>Your cart is empty</h3><p>{demo ? 'Explore a sample menu and add available food to get started.' : 'Explore a current menu and add available food to prepare a cart. Verified students can review configured delivery quotes.'}</p><div className="container1">
        {context?.restaurantId && <Link className="button-link" to={restaurantPath(context.restaurantId, campusId)}>{demo ? 'Return to sample menu' : 'Return to menu'}</Link>}
        <Link className="button-link button-secondary" to={browsePath(campusId)}>{findCampus(campusId) ? `Browse ${findCampus(campusId).name}` : 'Choose a campus'}</Link>
      </div></div> : <>
        <div className="cart-restaurant"><div><p className="auth-eyebrow">One restaurant · One campus</p><h3>{cart.restaurantName}</h3><p>{findCampus(cart.campusId).name}</p></div><Link className="button-link button-secondary" to={restaurantPath(cart.restaurantId, cart.campusId)}>Continue with this menu</Link></div>
        <div className="cart-layout"><section aria-labelledby="cart-items-title"><div className="student-results-heading"><h3 id="cart-items-title">Food items</h3><p>{totals.quantity} item(s)</p></div><div className="cart-lines">{cart.items.map((item) => <CartLine key={item.itemId} item={item} onRemove={(id) => { remove(id); headingRef.current?.focus(); }} />)}</div>
          <button className="button-secondary cart-clear" disabled={busy} onClick={requestClear}>Clear cart</button>
        </section>
        <aside className="cart-summary" aria-labelledby="cart-summary-title"><h3 id="cart-summary-title">Food summary</h3><dl><div><dt>Food subtotal{!demo && !validated ? ' (unvalidated snapshot)' : ''}</dt><dd>{formatETB(totals.subtotalMinor)}</dd></div><div><dt>Delivery fee</dt><dd>Not yet quoted</dd></div></dl><p>Delivery is distance-priced and restaurant-managed. Configured fees must be strictly below 100 ETB. An active destination and restaurant configuration are required; no fee is assumed.</p><p className="cart-subtotal-note">The food subtotal excludes delivery and is not a final payable total.</p>{demo ? <><Link className="button-link cart-checkout-action" to="/checkout">Review demo checkout</Link><p className="cart-checkout-note">Verified synthetic students can use checkout in the isolated harness. Live checkout remains unavailable.</p></> : <><Link className="button-link cart-checkout-action" to="/checkout">Review delivery quote</Link><p className="cart-checkout-note">Verified students can review configured destinations and server-issued quotes, then submit an order for cash on delivery. Backend items cannot enter synthetic checkout.</p></>}</aside></div>
      </>}
    </section>
  );
};

export default CartPage;
