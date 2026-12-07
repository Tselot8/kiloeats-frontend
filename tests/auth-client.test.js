import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient, parseServerIdentity } from '../src/utils/authClient.js';
import { accessDecision, identityDestination } from '../src/utils/identity.js';
import { identityScopeKey, operationalServiceReady } from '../src/utils/serviceReadiness.js';
import { authProxyTarget } from '../authProxy.js';

const id = '16000000-0000-4000-8000-000000000001';
const restaurantId = '16000000-0000-4000-8000-000000000002';
const student = { status: 'ready', role: 'student', accountStatus: 'active', emailVerified: false,
  user: { id, name: 'Synthetic Student', email: 'synthetic@example.test', campusId: 'aau-4k' }, verification: { status: 'not-submitted' } };
const guest = { status: 'ready', role: 'guest' };
const proof = 'a'.repeat(43), rotated = 'b'.repeat(43);
const response = (value, status = 200) => Response.json(value, { status });
const error = (code, status) => response({ error: { code, message: 'Do not reflect arbitrary server text' } }, status);

test('server identity parsing validates roles, account state, IDs, campuses and verification, and strips unknown fields', () => {
  assert.deepEqual(parseServerIdentity(guest), guest);
  assert.deepEqual(parseServerIdentity({ ...student, fixture: true, password: 'never-forward', verificationService: {} }), student);
  for (const value of [null, [], {}, { role: 'guest' }, { ...guest, user: student.user },
    { ...student, accountStatus: 'disabled' }, { ...student, role: 'owner' }, { ...student, emailVerified: undefined },
    { ...student, user: { ...student.user, id: 'fake' } }, { ...student, user: { ...student.user, campusId: 'bad' } },
    { ...student, verification: { status: 'email-only' } }]) assert.throws(() => parseServerIdentity(value), (error) => error.code === 'MALFORMED_RESPONSE');
});

test('zero/multiple restaurant memberships do not invent a workspace; single assignment must agree', () => {
  const staff = { ...student, role: 'restaurant-staff', memberships: [] };
  delete staff.verification;
  assert.equal(accessDecision('merchant', parseServerIdentity(staff)), 'allowed');
  assert.equal(identityDestination(parseServerIdentity(staff)), '/');
  const member = { restaurantId, restaurantName: 'Synthetic Kitchen', status: 'approved', restaurantStatus: 'approved' };
  assert.throws(() => parseServerIdentity({ ...staff, memberships: [member] }));
  const parsed = parseServerIdentity({ ...staff, memberships: [member], restaurantId, restaurantName: member.restaurantName });
  assert.equal(parsed.restaurantId, restaurantId);
  assert.throws(() => parseServerIdentity({ ...staff, memberships: [member, member] }));
  assert.throws(() => parseServerIdentity({ ...staff, restaurantId }));
  const multiple = parseServerIdentity({ ...staff, memberships: [member, { ...member, restaurantId: id }] });
  assert.equal(multiple.restaurantId, undefined);
  assert.equal(multiple.memberships.length, 2);
});

test('client is same-origin, cookie enabled, independent from merchant URL and rotates CSRF for explicit writes', async () => {
  const calls = [];
  let current = proof;
  const client = createAuthClient({ fetcher: async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.redirect, 'error');
    if (url === '/auth/me') return response(guest);
    if (url === '/auth/csrf') return response({ csrfToken: current });
    assert.equal(options.headers['X-CSRF-Token'], current);
    if (url === '/auth/login') { current = rotated; return response({ identity: student, csrfToken: rotated }); }
    if (url === '/auth/logout') return new Response(null, { status: 204 });
    throw new Error('Unexpected fixture request');
  } });
  assert.deepEqual(await client.read(), guest);
  assert.deepEqual(await client.submit('login', { email: student.user.email, password: 'synthetic-only-password' }), { identity: student });
  await client.logout();
  assert.deepEqual(calls.map(({ url }) => url), ['/auth/me', '/auth/csrf', '/auth/login', '/auth/csrf', '/auth/logout']);
  assert.equal(calls.at(-1).options.headers['X-CSRF-Token'], rotated);
});

test('registration is confirmed only by the documented 201 and never establishes identity', async () => {
  const client = createAuthClient({ fetcher: async (url) => url.endsWith('csrf') ? response({ csrfToken: proof }) : response({ status: 'registered' }, 201) });
  assert.deepEqual(await client.submit('signup', {}), { status: 'registered' });
  const malformed = createAuthClient({ fetcher: async (url) => url.endsWith('csrf') ? response({ csrfToken: proof }) : response({ status: 'registered' }) });
  await assert.rejects(() => malformed.submit('signup', {}), (error) => error.uncertain && error.code === 'MALFORMED_RESPONSE');
});

test('expired sessions are confirmed guests; network, HTTP and malformed responses are distinct failures', async () => {
  assert.deepEqual(await createAuthClient({ fetcher: async () => response(guest) }).read(), guest);
  for (const [fetcher, code] of [
    [async () => { throw new Error('synthetic secret must not escape'); }, 'NETWORK_ERROR'],
    [async () => error('IDENTITY_UNAVAILABLE', 503), 'IDENTITY_UNAVAILABLE'],
    [async () => response({ status: 'ready', role: 'unknown' }), 'MALFORMED_RESPONSE'],
    [async () => new Response('<html>SPA fallback</html>', { headers: { 'Content-Type': 'text/html' } }), 'MALFORMED_RESPONSE'],
    [async () => new Response('{invalid', { headers: { 'Content-Type': 'application/json' } }), 'MALFORMED_RESPONSE'],
  ]) await assert.rejects(() => createAuthClient({ fetcher }).read(), (error) => error.code === code && !error.message.includes('secret'));
});

test('CSRF rejection never repeats a write; the next explicit attempt bootstraps a fresh token', async () => {
  const calls = [];
  const client = createAuthClient({ fetcher: async (url) => { calls.push(url); return url.endsWith('csrf') ? response({ csrfToken: proof }) : error('CSRF_REJECTED', 403); } });
  await assert.rejects(() => client.submit('login', {}), (error) => error.code === 'CSRF_REJECTED' && !error.uncertain);
  assert.deepEqual(calls, ['/auth/csrf', '/auth/login']);
  await assert.rejects(() => client.submit('login', {}));
  assert.deepEqual(calls, ['/auth/csrf', '/auth/login', '/auth/csrf', '/auth/login']);
});

test('failed or malformed CSRF bootstrap never sends credentials to a mutation endpoint', async () => {
  for (const proofResponse of [response({ csrfToken: 'invalid' }), error('RATE_LIMITED', 429)]) {
    const calls = [];
    const client = createAuthClient({ fetcher: async (url) => { calls.push(url); return proofResponse; } });
    await assert.rejects(() => client.submit('login', { email: 'synthetic@example.test', password: 'synthetic-only-password' }));
    assert.deepEqual(calls, ['/auth/csrf']);
  }
});

test('network loss, 5xx, bad receipt and timeout after a write are uncertain, with no automatic write retry', async () => {
  for (const outcome of ['network', 'http', 'malformed', 'timeout']) {
    let writes = 0;
    const client = createAuthClient({ timeoutMs: 20, fetcher: async (url, options) => {
      if (url.endsWith('csrf')) return response({ csrfToken: proof });
      writes++;
      if (outcome === 'network') throw new Error('synthetic-only-password');
      if (outcome === 'http') return error('INTERNAL_ERROR', 500);
      if (outcome === 'timeout') return new Promise((_, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted'))));
      return response({ identity: guest, csrfToken: rotated });
    } });
    await assert.rejects(() => client.submit('login', {}), (error) => error.uncertain && !error.message.includes('password'));
    assert.equal(writes, 1);
  }
});

test('duplicate submissions are rejected before a second bootstrap or write', async () => {
  let release, writes = 0;
  const client = createAuthClient({ fetcher: async (url) => {
    if (url.endsWith('csrf')) return response({ csrfToken: proof });
    writes++;
    return new Promise((resolve) => { release = () => resolve(response({ status: 'registered' }, 201)); });
  } });
  const pending = client.submit('signup', {});
  await assert.rejects(() => client.submit('signup', {}), (error) => error.code === 'BUSY');
  while (!release) await new Promise((resolve) => setTimeout(resolve, 0));
  release(); await pending;
  assert.equal(writes, 1);
});

test('permission never enables unfinished operational services for real identities; scope changes discard cached work', () => {
  for (const area of ['merchant', 'admin', 'checkout']) {
    assert.equal(operationalServiceReady(area), false);
    assert.equal(operationalServiceReady(area, undefined, true), true);
  }
  assert.equal(operationalServiceReady('student', 'student-orders'), false);
  assert.equal(operationalServiceReady('student'), true);
  assert.notEqual(identityScopeKey(student), identityScopeKey(guest));
  assert.notEqual(identityScopeKey(student), identityScopeKey({ ...student, user: { ...student.user, id: restaurantId } }));
  assert.notEqual(identityScopeKey(student), identityScopeKey({ ...student, verification: { status: 'verified' } }));
  assert.equal(identityDestination(student, '//evil.invalid'), '/browse');
  assert.equal(identityDestination(student, '/orders'), '/account');
  assert.equal(identityDestination(student, '/cart?campus=aau-5k&password=never'), '/cart?campus=aau-5k');
});

test('proxy accepts only local origins without credentials, independently of public Vite variables', () => {
  assert.equal(authProxyTarget(), 'http://127.0.0.1:3001');
  for (const value of ['https://remote.invalid', 'http://user:secret@localhost:3001', 'http://localhost:3001/auth', 'http://localhost:3001?secret=x']) assert.throws(() => authProxyTarget(value));
});
