import { useEffect, useRef, useState } from 'react';
import { Link, useMatch, useNavigate } from 'react-router-dom';
import { useIdentity } from '../context/IdentityContext.js';

const SessionControls = () => {
  const { identity, authenticate, reload, authPending, isolated } = useIdentity();
  const [message, setMessage] = useState('');
  const [leaving, setLeaving] = useState(false);
  const pending = useRef(false);
  const previousIdentity = useRef(null);
  const navigate = useNavigate();
  const login = useMatch('/login');
  useEffect(() => {
    if (identity.status !== 'ready') return;
    const principal = `${identity.role}:${identity.user?.id || ''}`;
    if (previousIdentity.current !== null && previousIdentity.current !== principal && identity.role !== 'guest') setMessage('');
    previousIdentity.current = principal;
  }, [identity.status, identity.role, identity.user?.id]);
  const logout = async () => {
    if (pending.current) return;
    pending.current = true; setLeaving(true); setMessage('');
    try {
      const result = await authenticate('logout');
      if (result.state === 'success') { setMessage(isolated ? 'Signed out. Your demo cart is preserved.' : 'Signed out. Your cart is preserved.'); navigate('/browse', { replace: true }); }
      else setMessage(result.uncertain ? 'Logout could not be confirmed. Check your current session; the request was not repeated.' : 'Logout failed. Check your current session before trying again.');
    } finally { pending.current = false; setLeaving(false); }
  };
  const authenticated = identity.status === 'ready' && identity.role !== 'guest';
  return <div className="session-controls">
    {authenticated && !isolated || leaving ? <button type="button" className="button-secondary account-link" disabled={authPending || leaving} onClick={logout}>{leaving ? 'Logging out…' : 'Log out'}</button>
      : <Link to="/login" className={`button-link button-secondary account-link${login ? ' is-current' : ''}`} aria-current={login ? 'page' : undefined}>{isolated && authenticated ? 'Shared login' : 'Log in'}</Link>}
    {message && <p className="session-feedback" role="status">{message}<button type="button" className="button-secondary" onClick={reload}>Check current session</button></p>}
  </div>;
};
export default SessionControls;
