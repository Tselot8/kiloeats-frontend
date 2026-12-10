import test from 'node:test';
import assert from 'node:assert/strict';
import { createRestaurantProfileClient, parseBackendProfile, RestaurantProfileError } from '../src/utils/restaurantProfileClient.js';
import { createRestaurantProfileState, profileOwnerKey } from '../src/utils/restaurantProfileState.js';
import { operationalServiceReady } from '../src/utils/serviceReadiness.js';

const a = '17000000-0000-4000-8000-000000000001', b = '17000000-0000-4000-8000-000000000002';
const fields = { name: 'Synthetic Kitchen', email: 'kitchen@example.test', location: 'Synthetic campus entrance', openingHours: 'Mon–Fri', cuisineType: 'Ethiopian' };
const profile = (id = a, version = 1) => ({ id, version, ...fields });
const membership = (restaurantId = a) => ({ restaurantId, restaurantName: 'Synthetic Kitchen', status: 'approved', restaurantStatus: 'approved' });
const staff = (memberships = [membership()], id = a) => ({ status: 'ready', role: 'restaurant-staff', user: { id }, memberships });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const response = (value, status = 200) => Response.json(value, { status });

test('profile parser rejects wrong-restaurant, malformed, empty and legacy nested responses', () => {
  assert.deepEqual(parseBackendProfile({ profile: profile() }, a), profile());
  assert.deepEqual(parseBackendProfile({ profile: { ...profile(), email: '', location: '', openingHours: '', cuisineType: '' } }, a).email, '');
  for (const data of [null, {}, { profile: null }, { restaurant: profile() }, { profile: profile(b) },
    { profile: { ...profile(), version: '1' } }, { profile: { ...profile(), email: null } }]) assert.throws(() => parseBackendProfile(data, a));
});

test('profile client uses only new same-origin endpoints, current CSRF and flat/versioned fields', async () => {
  const calls = [];
  const client = createRestaurantProfileClient({ fetcher: async (url, options) => {
    calls.push({ url, options });
    assert.equal(options.credentials, 'same-origin'); assert.equal(options.redirect, 'error');
    if (url === '/auth/csrf') return response({ csrfToken: 'x'.repeat(43) });
    assert.equal(url, `/api/restaurants/${a}/profile`);
    if (options.method === 'GET') return response({ profile: profile() });
    assert.equal(options.headers['X-CSRF-Token'], 'x'.repeat(43));
    assert.deepEqual(JSON.parse(options.body), { version: 1, ...fields });
    return response({ profile: profile(a, 2) });
  } });
  await client.read(a);
  assert.deepEqual(await client.save(profile(), { ...fields, name: ' Synthetic Kitchen ', role: 'never-forward' }), profile(a, 2));
  assert.deepEqual(calls.map(({ url }) => url), [`/api/restaurants/${a}/profile`, '/auth/csrf', `/api/restaurants/${a}/profile`]);
});

test('bad IDs/fields and failed CSRF bootstrap never reach a profile write', async () => {
  const calls = [];
  const client = createRestaurantProfileClient({ fetcher: async (url) => { calls.push(url); return response({ csrfToken: 'bad' }); } });
  await assert.rejects(() => client.read('https://external.invalid'));
  await assert.rejects(() => client.save(profile(), { ...fields, email: 'bad' }));
  assert.equal(calls.length, 0);
  await assert.rejects(() => client.save(profile(), fields));
  assert.deepEqual(calls, ['/auth/csrf']);
});

test('failed/malformed writes are never repeated and uncertain results are identified honestly', async () => {
  for (const outcome of ['network', 'http', 'wrong-id', 'wrong-version', 'wrong-values', 'conflict']) {
    let writes = 0;
    const client = createRestaurantProfileClient({ fetcher: async (url) => {
      if (url.endsWith('/csrf')) return response({ csrfToken: 'x'.repeat(43) });
      writes++;
      if (outcome === 'network') throw new Error('sensitive arbitrary echo');
      if (outcome === 'http' || outcome === 'conflict') return response({ error: { code: outcome === 'conflict' ? 'PROFILE_CONFLICT' : 'INTERNAL_ERROR', message: 'must not echo' } }, outcome === 'conflict' ? 409 : 500);
      return response({ profile: outcome === 'wrong-id' ? profile(b, 2) : outcome === 'wrong-version' ? profile(a, 8) : { ...profile(a, 2), name: 'Unexpected canonical name' } });
    } });
    await assert.rejects(() => client.save(profile(), fields), (error) => error.uncertain === (outcome !== 'conflict') && !error.message.includes('echo'));
    assert.equal(writes, 1);
  }
});

test('selection never silently picks a restaurant when several are approved; unapproved membership does not fetch', async () => {
  const calls = [];
  const client = { async read(id) { calls.push(id); return profile(id); } };
  const state = createRestaurantProfileState(client);
  state.identify(staff([membership(), membership(b)])); await tick();
  assert.equal(state.getSnapshot().selected, ''); assert.deepEqual(calls, []);
  state.select(b, profileOwnerKey(staff([membership(), membership(b)]))); await tick();
  assert.equal(state.getSnapshot().profile.id, b); assert.deepEqual(calls, [b]);
  state.identify(staff([{ ...membership(), status: 'rejected' }])); await tick();
  assert.equal(state.getSnapshot().selected, ''); assert.equal(state.getSnapshot().profile, null); assert.deepEqual(calls, [b]);
});

test('failed saves retain draft and last confirmed profile; displayed state changes only after confirmed success', async () => {
  let mode = 'failure', writes = 0, release;
  const state = createRestaurantProfileState({ async read() { return profile(); }, async save(_original, values) {
    writes++; if (mode === 'failure') throw new RestaurantProfileError('INVALID_PROFILE', { status: 400 });
    return new Promise((resolve) => { release = () => resolve({ ...profile(a, 2), ...values }); });
  } });
  const actor = staff(), owner = profileOwnerKey(actor);
  state.identify(actor); await tick(); state.open(owner); state.edit({ ...fields, name: 'Synthetic edited draft' }, owner);
  await state.save(owner);
  assert.equal(state.getSnapshot().draft.name, 'Synthetic edited draft'); assert.equal(state.getSnapshot().profile.name, fields.name);
  mode = 'success'; const pending = state.save(owner); await state.save(owner);
  assert.equal(writes, 2); assert.equal(state.getSnapshot().saving, true); assert.equal(state.getSnapshot().profile.version, 1);
  release(); await pending;
  assert.equal(state.getSnapshot().draft, null); assert.equal(state.getSnapshot().profile.name, 'Synthetic edited draft');
});

test('conflicts require deliberate read/review/rebase, keep input and do not automatically save', async () => {
  let current = profile(), writes = 0;
  const state = createRestaurantProfileState({ async read() { return current; }, async save(original, values) {
    writes++; if (original.version !== current.version) throw new RestaurantProfileError('PROFILE_CONFLICT', { status: 409 });
    current = { ...current, ...values, version: current.version + 1 }; return current;
  } });
  const actor = staff(), owner = profileOwnerKey(actor);
  state.identify(actor); await tick(); state.open(owner); state.edit({ ...fields, name: 'Synthetic my draft' }, owner);
  current = { ...profile(a, 2), email: 'other-edit@example.test' };
  await state.save(owner); await state.save(owner);
  assert.equal(writes, 1); assert.equal(state.getSnapshot().blocked, true); assert.equal(state.getSnapshot().draft.name, 'Synthetic my draft');
  await state.review(); assert.equal(writes, 1); assert.equal(state.getSnapshot().review.email, 'other-edit@example.test');
  state.rebase(owner); assert.equal(writes, 1); assert.equal(state.getSnapshot().base.version, 2); assert.equal(state.getSnapshot().draft.email, fields.email);
  await state.save(owner); assert.equal(writes, 2); assert.equal(state.getSnapshot().profile.version, 3);
});

test('uncertain outcomes reconcile with a read, never claim the old write succeeded, and allow adopting current data', async () => {
  let current = profile(), writes = 0;
  const state = createRestaurantProfileState({ async read() { return current; }, async save(_original, values) {
    writes++; current = { ...profile(a, 2), ...values }; throw new RestaurantProfileError('NETWORK_ERROR', { uncertain: true });
  } });
  const actor = staff(), owner = profileOwnerKey(actor);
  state.identify(actor); await tick(); state.open(owner); await state.save(owner);
  assert.equal(state.getSnapshot().blocked, true); assert.equal(state.getSnapshot().profile.version, 1); assert.ok(state.getSnapshot().draft);
  await state.review(); state.useCurrent(owner);
  assert.equal(writes, 1); assert.equal(state.getSnapshot().profile.version, 2); assert.equal(state.getSnapshot().draft, null);
  assert.match(state.getSnapshot().success, /latest read/);
});

test('read/review failures preserve prior data and drafts rather than claiming empty success', async () => {
  let fail = false;
  const state = createRestaurantProfileState({ async read() { if (fail) throw new RestaurantProfileError('NETWORK_ERROR'); return profile(); } });
  const actor = staff(), owner = profileOwnerKey(actor);
  state.identify(actor); await tick(); fail = true; await state.reload();
  assert.equal(state.getSnapshot().phase, 'error'); assert.equal(state.getSnapshot().profile.version, 1);
  fail = false; await state.reload(); state.open(owner); state.edit({ ...fields, name: 'Preserved synthetic input' }, owner);
  fail = true; await state.review();
  assert.equal(state.getSnapshot().draft.name, 'Preserved synthetic input'); assert.ok(state.getSnapshot().error);
});

test('same-identity checks retain the draft; selection/refresh are blocked during edits; confirmed identity changes clear it', async () => {
  let reads = 0;
  const state = createRestaurantProfileState({ async read(id) { reads++; return profile(id); } });
  const actor = staff(), owner = profileOwnerKey(actor);
  state.identify(actor); await tick(); state.open(owner); state.edit({ ...fields, name: 'Synthetic unsaved input' }, owner);
  state.identify({ status: 'loading' }); state.identify(actor); await state.reload(); state.select(b, owner);
  assert.equal(state.getSnapshot().draft.name, 'Synthetic unsaved input'); assert.equal(reads, 1); assert.equal(state.getSnapshot().selected, a);
  state.identify({ status: 'ready', role: 'guest' });
  assert.equal(state.getSnapshot().draft, null); assert.equal(state.getSnapshot().profile, null);
});

test('late read/save responses cannot restore another identity or restaurant snapshot', async () => {
  let releaseRead, releaseSave;
  const state = createRestaurantProfileState({ async read(id) {
    if (id === a) return new Promise((resolve) => { releaseRead = () => resolve(profile(a)); }); return profile(b);
  }, async save() { return new Promise((resolve) => { releaseSave = () => resolve(profile(b, 2)); }); } });
  const first = staff(), second = staff([membership(b)], b);
  state.identify(first); state.identify(second); await tick(); releaseRead(); await tick();
  assert.equal(state.getSnapshot().profile.id, b);
  const owner = profileOwnerKey(second); state.open(owner); const pending = state.save(owner);
  state.identify({ status: 'ready', role: 'guest' }); releaseSave(); await pending;
  assert.equal(state.getSnapshot().profile, null); assert.equal(state.getSnapshot().draft, null);
});

test('membership response ordering does not discard a same-permission draft', async () => {
  const first = staff([membership(a), membership(b)]), reordered = staff([membership(b), membership(a)]);
  const state = createRestaurantProfileState({ async read(id) { return profile(id); } });
  state.identify(first); state.select(a, profileOwnerKey(first)); await tick(); state.open(profileOwnerKey(first));
  state.edit({ ...fields, name: 'Synthetic draft kept across reordered memberships' }, profileOwnerKey(first));
  state.identify(reordered);
  assert.equal(profileOwnerKey(first), profileOwnerKey(reordered));
  assert.equal(state.getSnapshot().draft.name, 'Synthetic draft kept across reordered memberships');
});

test('only live profiles gain service readiness; all other unfinished operations stay blocked', () => {
  assert.equal(operationalServiceReady('merchant', 'profile'), true);
  assert.equal(operationalServiceReady('merchant'), false);
  assert.equal(operationalServiceReady('admin'), false);
  assert.equal(operationalServiceReady('checkout'), false);
  assert.equal(operationalServiceReady('student', 'student-orders'), false);
});
