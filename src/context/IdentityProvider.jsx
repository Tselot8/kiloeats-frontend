import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IDENTITY_SERVICE, normalizeIdentity, VERIFICATION_SERVICE } from '../utils/identity.js';
import { IdentityContext } from './IdentityContext.js';
import { AUTH_CLIENT } from '../utils/authClient.js';
import { submitAuth } from '../utils/auth.js';
import { useLocation } from 'react-router-dom';

const UNAVAILABLE_AUTH = Object.freeze({ available: false });
const IdentityProvider = ({ children, service, verificationService = VERIFICATION_SERVICE, isolated = false }) => {
  const identityService = isolated ? service || IDENTITY_SERVICE : AUTH_CLIENT;
  const authService = isolated ? UNAVAILABLE_AUTH : AUTH_CLIENT;
  const location = useLocation();
  const routeKey = isolated ? 'isolated' : location.pathname;
  const [identity, setIdentity] = useState({ status: 'loading', role: null });
  const [authPending, setAuthPending] = useState(false);
  const request = useRef(null);
  const busy = useRef(false);
  const mounted = useRef(false);
  const channel = useRef(null);
  const checkedAt = useRef(0);
  const reload = useCallback(async () => {
    if (busy.current) return null;
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setIdentity({ status: 'loading', role: null });
    try {
      const response = await identityService.read({ signal: controller.signal });
      const next = isolated ? normalizeIdentity(response) : response;
      if (!controller.signal.aborted && mounted.current) { checkedAt.current = Date.now(); setIdentity(next); return next; }
    } catch {
      if (!controller.signal.aborted && mounted.current) setIdentity({ status: 'unavailable', role: null });
    }
    return null;
  }, [identityService, isolated]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; request.current?.abort(); }; }, []);
  useEffect(() => { void reload(); }, [reload, routeKey]);
  useEffect(() => {
    if (isolated) return;
    const focus = () => { if (document.visibilityState === 'visible') void reload(); };
    const activity = () => { if (Date.now() - checkedAt.current >= 30000) { checkedAt.current = Date.now(); void reload(); } };
    window.addEventListener('focus', focus); document.addEventListener('visibilitychange', focus);
    window.addEventListener('pointerdown', activity); window.addEventListener('keydown', activity);
    try {
      if (typeof BroadcastChannel === 'function') { channel.current = new BroadcastChannel('kiloeats-auth'); channel.current.onmessage = () => { void reload(); }; }
    } catch { channel.current = null; } // Restricted storage contexts still use focus/activity revalidation.
    return () => {
      window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', focus);
      window.removeEventListener('pointerdown', activity); window.removeEventListener('keydown', activity);
      channel.current?.close(); channel.current = null;
    };
  }, [reload, isolated]);
  const authenticate = useCallback(async (mode, values) => {
    if (busy.current) return { state: 'error', code: 'BUSY' };
    busy.current = true; setAuthPending(true); request.current?.abort();
    setIdentity({ status: 'loading', role: null });
    let result;
    try {
      result = mode === 'logout' ? await authService.logout().then(() => ({ state: 'success' })) : await submitAuth(mode, values, authService);
      if (!mounted.current) return result;
      if (result.state === 'success' && mode === 'login') setIdentity(result.identity);
      else if (result.state === 'success' && mode === 'logout') setIdentity({ status: 'ready', role: 'guest' });
      else setIdentity({ status: 'unavailable', role: null });
      channel.current?.postMessage('changed');
    } catch (error) {
      result = { state: 'error', code: error?.code, uncertain: error?.uncertain === true };
      if (mounted.current) setIdentity({ status: 'unavailable', role: null });
    } finally { busy.current = false; if (mounted.current) setAuthPending(false); }
    if (mounted.current && (result.state !== 'success' || mode === 'signup')) await reload(); // Read-only reconciliation, never a repeated write.
    return result;
  }, [authService, reload]);
  const value = useMemo(() => ({ identity, reload, verificationService: isolated ? verificationService : VERIFICATION_SERVICE, isolated, authService, authenticate, authPending }),
    [identity, reload, verificationService, isolated, authService, authenticate, authPending]);
  return <IdentityContext.Provider value={value}>{children}</IdentityContext.Provider>;
};
IdentityProvider.propTypes = {
  children: (props) => props.children == null ? new Error('IdentityProvider requires content.') : null,
  service: (props) => props.service != null && typeof props.service.read !== 'function' ? new Error('Identity service requires read().') : null,
  verificationService: (props) => props.verificationService != null && typeof props.verificationService.available !== 'boolean' ? new Error('Verification service must declare availability.') : null,
  isolated: (props) => props.isolated != null && typeof props.isolated !== 'boolean' ? new Error('Isolated must be boolean.') : null,
};
export default IdentityProvider;
