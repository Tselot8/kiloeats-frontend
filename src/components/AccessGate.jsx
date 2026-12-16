import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useIdentity } from '../context/IdentityContext.js';
import { accessDecision, safeReturnPath } from '../utils/identity.js';
import { identityScopeKey, operationalServiceReady } from '../utils/serviceReadiness.js';
import { Fragment } from 'react';

const AccessGate = ({ area, children, operation }) => {
  const { identity, reload, isolated } = useIdentity();
  const location = useLocation();
  const permission = accessDecision(area, identity);
  const decision = permission === 'allowed' && !operationalServiceReady(area, operation, isolated) ? 'service-unavailable' : permission;
  const wrapper = useRef(null);
  const hadFocus = useRef(false);
  useEffect(() => {
    const heading = wrapper.current?.querySelector('h2');
    if (heading) document.title = `${heading.textContent} | KiloEats`;
    if (decision !== 'loading' && hadFocus.current && document.activeElement === document.body) {
      heading?.setAttribute('tabindex', '-1'); heading?.focus();
    }
  }, [decision]);
  const returnTo = safeReturnPath(location.pathname + location.search);
  return <div ref={wrapper} onFocusCapture={() => { hadFocus.current = true; }}>
    {decision === 'allowed' ? <Fragment key={identityScopeKey(identity)}>{children}</Fragment> : <section className="route-message access-state" aria-labelledby="access-title">
      <h2 id="access-title">{decision === 'loading' ? 'Checking access' : decision === 'login-required' ? 'Log in required' : decision === 'verification-required' ? 'Student verification required' : decision === 'unavailable' ? 'Identity unavailable' : decision === 'service-unavailable' ? area === 'merchant' ? 'Restaurant management unavailable' : area === 'admin' ? 'Admin review unavailable' : operation === 'student-orders' ? 'Student orders unavailable' : 'Checkout unavailable' : 'Access denied'}</h2>
      {decision === 'loading' ? <p role="status">Checking the current identity…</p>
        : decision === 'unavailable' ? <><p role="alert">Your identity could not be determined. This workspace has not been opened.</p><button className="button-secondary" onClick={reload}>Retry identity check</button></>
          : decision === 'login-required' ? <><p>This area requires a {area === 'merchant' ? 'platform-provisioned restaurant staff' : area === 'admin' ? 'platform-provisioned admin' : 'student'} identity. Sign in through shared login.</p><p>You can continue browsing and preparing your cart.</p><Link className="button-link" to={`/login?returnTo=${encodeURIComponent(returnTo)}`}>Go to shared login</Link></>
            : decision === 'service-unavailable' ? <><p>Your account has the appropriate role, but this live service has not been implemented. No legacy merchant requests or synthetic operations are started.</p>{area === 'merchant' && <p>{identity.memberships?.length === 0 ? 'No restaurant membership is assigned.' : identity.restaurantId ? `Restaurant: ${identity.restaurantName}.` : 'Multiple or pending memberships do not select a live restaurant workspace.'}</p>}<p>{isolated ? 'Restaurant browsing and the cart remain clearly labeled demos.' : 'Restaurant browsing and cart preparation use the public catalog.'} Live ordering remains unavailable. Evidence upload is not supported.</p></>
            : decision === 'verification-required' ? <><p>{isolated ? 'Demo checkout requires a verified synthetic student.' : 'Checkout requires current verified student status.'} Your verification is {identity.verification.status === 'not-submitted' ? 'not submitted' : identity.verification.status}. Your cart is preserved.</p><p>Review your student account for the next steps. Verification requests and history are available on your account page. Evidence upload remains unavailable. Checkout also requires a configured delivery destination and a valid reviewed quote.</p><Link className="button-link" to="/account">Review student verification</Link></>
              : <p>This identity does not have access to the {area === 'merchant' ? 'restaurant workspace' : area === 'admin' ? 'admin area' : area === 'checkout' ? 'verified-student checkout' : 'student account'}. Public signup cannot grant restaurant or admin access.</p>}
      {decision !== 'loading' && <div className="container1 access-recovery"><Link className="button-link button-secondary" to="/browse">Browse restaurants</Link><Link className="button-link button-secondary" to="/cart">{isolated ? 'View demo cart' : 'View cart'}</Link>{identity.role === 'student' && <Link className="button-link button-secondary" to="/account">Student account</Link>}</div>}
    </section>}
  </div>;
};
AccessGate.propTypes = {
  area: (props) => typeof props.area !== 'string' ? new Error('AccessGate requires an area.') : null,
  children: (props) => props.children == null ? new Error('AccessGate requires content.') : null,
  operation: (props) => props.operation != null && typeof props.operation !== 'string' ? new Error('Operation must be text.') : null,
};
export default AccessGate;
