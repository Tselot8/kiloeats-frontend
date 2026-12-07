import { findCampus } from './studentBrowsing.js';
import { normalizeIdentity, VERIFICATION_STATES } from './identity.js';

// Authentication is always same-origin /auth, independently of the legacy
// merchant API. The development proxy target is server-only configuration.
export const AUTH_BASE_PATH = '/auth';
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const uuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
const token = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const text = (value, maximum) => typeof value === 'string' && value.trim().length > 0 && [...value].length <= maximum;
const approval = (value) => ['pending', 'approved', 'rejected'].includes(value);

export class AuthClientError extends Error {
  constructor(code, { uncertain = false, status = 0 } = {}) {
    super('Authentication request could not be confirmed.');
    this.code = code; this.uncertain = uncertain; this.status = status;
  }
}

export function parseServerIdentity(value) {
  const invalid = () => { throw new AuthClientError('MALFORMED_RESPONSE'); };
  if (!record(value) || value.status !== 'ready') return invalid();
  if (value.role === 'guest') {
    if (Object.keys(value).some((key) => !['status', 'role'].includes(key))) return invalid();
    return { status: 'ready', role: 'guest' };
  }
  if (!['student', 'restaurant-staff', 'admin'].includes(value.role) || value.accountStatus !== 'active'
    || typeof value.emailVerified !== 'boolean' || !record(value.user) || !uuid(value.user.id)
    || !text(value.user.name, 120) || !text(value.user.email, 254)) return invalid();
  const user = { id: value.user.id, name: value.user.name, email: value.user.email };
  const identity = { status: 'ready', role: value.role, accountStatus: 'active', emailVerified: value.emailVerified, user };
  if (value.role === 'student') {
    if (!findCampus(value.user.campusId) || !record(value.verification) || !VERIFICATION_STATES.includes(value.verification.status)) return invalid();
    user.campusId = value.user.campusId;
    identity.verification = { status: value.verification.status };
  }
  if (value.role === 'restaurant-staff') {
    if (!Array.isArray(value.memberships) || value.memberships.length > 1000) return invalid();
    const ids = new Set();
    identity.memberships = value.memberships.map((entry) => {
      if (!record(entry) || !uuid(entry.restaurantId) || ids.has(entry.restaurantId.toLowerCase())
        || !text(entry.restaurantName, 500) || !approval(entry.status) || !approval(entry.restaurantStatus)) return invalid();
      ids.add(entry.restaurantId.toLowerCase());
      return { restaurantId: entry.restaurantId.toLowerCase(), restaurantName: entry.restaurantName, status: entry.status, restaurantStatus: entry.restaurantStatus };
    });
    const eligible = identity.memberships.filter((entry) => entry.status === 'approved' && entry.restaurantStatus === 'approved');
    if (eligible.length === 1) {
      if (value.restaurantId !== eligible[0].restaurantId || value.restaurantName !== eligible[0].restaurantName) return invalid();
      identity.restaurantId = value.restaurantId; identity.restaurantName = value.restaurantName;
    } else if (value.restaurantId !== undefined || value.restaurantName !== undefined) return invalid();
  }
  // Strip all unrecognized response fields; response data cannot enable a
  // fixture, verification adapter, or operational service.
  if (normalizeIdentity(identity).status !== 'ready') return invalid();
  return identity;
}

export function createAuthClient({ fetcher = (...args) => fetch(...args), timeoutMs = 10000 } = {}) {
  let csrf = null;
  let pending = false;
  async function request(path, { method = 'GET', payload, signal } = {}) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = setTimeout(abort, timeoutMs);
    const mutation = method === 'POST';
    try {
      const response = await fetcher(`${AUTH_BASE_PATH}/${path}`, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: controller.signal,
        headers: { Accept: 'application/json', ...(mutation ? { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf } : {}) },
        ...(mutation ? { body: JSON.stringify(payload) } : {}) });
      if (!response.ok) {
        // Never display arbitrary server messages that might echo credentials.
        let code = 'HTTP_ERROR';
        try { const data = await response.json(); if (/^[A-Z_]{1,60}$/.test(data?.error?.code)) code = data.error.code; } catch { /* Status still proves rejection for 4xx. */ }
        throw new AuthClientError(code, { status: response.status, uncertain: mutation && response.status >= 500 && code !== 'AUTH_BUSY' });
      }
      if (response.status !== ({ register: 201, logout: 204 }[path] || 200)) throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: mutation });
      if (response.status === 204) return null;
      if (!/^application\/json(?:;|$)/i.test(response.headers.get('content-type') || '')) throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: mutation });
      try { return await response.json(); }
      catch { throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: mutation }); }
    } catch (error) {
      if (error instanceof AuthClientError) throw error;
      throw new AuthClientError(controller.signal.aborted ? 'ABORTED' : 'NETWORK_ERROR', { uncertain: mutation });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
  }
  async function mutate(path, payload) {
    if (pending) throw new AuthClientError('BUSY');
    pending = true;
    try {
      // Bootstrap before each explicit mutation. This is a read, not a retry:
      // it picks up expiry and tokens rotated by another tab before any write.
      const proof = await request('csrf');
      if (!token(proof?.csrfToken)) throw new AuthClientError('MALFORMED_RESPONSE');
      csrf = proof.csrfToken;
      const result = await request(path, { method: 'POST', payload });
      if (path === 'login') {
        let identity;
        try { identity = parseServerIdentity(result?.identity); }
        catch { throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: true }); }
        if (identity.role === 'guest' || !token(result?.csrfToken)) throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: true });
        csrf = result.csrfToken;
        return { identity };
      }
      if (path === 'register' && (!record(result) || result.status !== 'registered')) throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: true });
      if (path === 'logout') {
        if (result !== null) throw new AuthClientError('MALFORMED_RESPONSE', { uncertain: true });
        csrf = null;
      }
      return result;
    } catch (error) { csrf = null; throw error; }
    finally { pending = false; }
  }
  return Object.freeze({ available: true,
    read: async ({ signal } = {}) => parseServerIdentity(await request('me', { signal })),
    submit: (mode, payload) => {
      if (!['signup', 'login'].includes(mode)) return Promise.reject(new AuthClientError('INVALID_MODE'));
      return mutate(mode === 'signup' ? 'register' : 'login', payload);
    },
    logout: () => mutate('logout', {}),
  });
}
export const AUTH_CLIENT = createAuthClient();
