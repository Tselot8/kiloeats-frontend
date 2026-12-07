import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useCart } from './CartContext.js';
import { CheckoutContext } from './CheckoutContext.js';
import { CHECKOUT_SERVICE, createCheckoutSession } from '../utils/checkout.js';
import { createStudentOrdersClient, createStudentOrderCancellations } from '../utils/studentOrders.js';
import { useIdentity } from './IdentityContext.js';
import { identityScopeKey } from '../utils/serviceReadiness.js';

const CheckoutProvider = ({ children, service = CHECKOUT_SERVICE }) => {
  const { identity, isolated } = useIdentity();
  const scope = identityScopeKey(identity);
  const operationalService = isolated ? service : CHECKOUT_SERVICE;
  const session = useMemo(() => createCheckoutSession(operationalService), [operationalService, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const studentOrders = useMemo(() => {
    const client = createStudentOrdersClient(operationalService);
    return { client, cancellations: createStudentOrderCancellations(client) };
  }, [operationalService, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  const { clearSubmittedCart, reviewCatalog } = useCart();
  const handled = useRef(new Set());
  const [savedDraft, saveDraft] = useState(null); // Memory only; never a storage effect.
  const draft = savedDraft?.scope === scope ? savedDraft.value : null;
  const setDraft = useMemo(() => (value) => saveDraft({ scope, value }), [scope]);
  useEffect(() => { saveDraft(null); handled.current.clear(); }, [scope]);
  useEffect(() => {
    if (handled.current.has(state)) return;
    if (state.phase === 'confirmed') { handled.current.add(state); clearSubmittedCart(state.attempt.cart, state.attempt.revision); }
    if (state.phase === 'review-required') { handled.current.add(state); reviewCatalog(state.catalog, state.revision); }
  }, [state, clearSubmittedCart, reviewCatalog]);
  const value = useMemo(() => ({ session, state, draft, setDraft, studentOrders }), [session, state, draft, setDraft, studentOrders]);
  return <CheckoutContext.Provider value={value}>{children}</CheckoutContext.Provider>;
};
CheckoutProvider.propTypes = {
  children: (props) => props.children == null ? new Error('CheckoutProvider requires content.') : null,
  service: (props) => props.service != null && typeof props.service.available !== 'boolean' ? new Error('Checkout service must declare availability.') : null,
};
export default CheckoutProvider;
