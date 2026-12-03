import process from 'node:process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createAuth } from '../src/auth/http.js';
import { createApp } from '../src/app.js';
import { createPool } from '../src/db.js';
import { migrate, seedDevelopment } from '../src/migrations.js';
import { digest, insertSession } from '../src/auth/sessions.js';
import { checkPassword } from '../src/auth/passwords.js';
import { provisionAccount } from '../src/auth/provision.js';
import { requireAuthenticated, requireStudent, requireVerifiedStudent, requireAdmin, requireRestaurantStaff } from '../src/auth/access.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';

const origin = 'http://localhost:5173';
const authEnv = { TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' };
const password = 'Synthetic password only 2026';
const registration = (email = `synthetic-${randomUUID()}@example.test`) => ({ name: 'Synthetic Student', email, password, campusId: 'aau-4k' });

async function owned(url, mode) {
  const config = loadConfig({ NODE_ENV: mode, DATABASE_URL: url });
  const token = process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db, token, `kiloeats-disposable:${token}`);
  const client = new pg.Client(config.db);
  await client.connect();
  try {
    const { rows: [row] } = await client.query(`SELECT current_database() AS database, host(inet_server_addr()) AS host,
      shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = current_database()`);
    assertDisposableTarget(row, token, row.comment);
  } catch (error) { await client.end(); throw error; }
  return { config, client };
}

// Cookie jar is confined to test memory; no browser storage or URL credentials.
function browser(base, cookieName = 'kiloeats_session') {
  const state = { cookie: '', csrf: '' };
  return { state,
    async request(path, { method = 'GET', body, headers = {}, sendOrigin = true, cookie = state.cookie } = {}) {
      // Each fixture starts/stops its own server. Avoid reusing an undici idle
      // socket if Windows immediately reassigns that port to the next fixture.
      const response = await fetch(base + path, { method, headers: { Connection: 'close', ...(sendOrigin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}), ...(method === 'POST' ? { 'X-CSRF-Token': state.csrf } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body) });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie?.startsWith(`${cookieName}=`)) state.cookie = setCookie.split(';')[0];
      return response;
    },
    async bootstrap() {
      const response = await this.request('/auth/csrf');
      assert.equal(response.status, 200);
      state.csrf = (await response.json()).csrfToken;
      return response;
    },
    async login(email, chosenPassword = password) {
      const response = await this.request('/auth/login', { method: 'POST', body: { email, password: chosenPassword } });
      if (response.status === 200) {
        const data = await response.clone().json();
        state.csrf = data.csrfToken;
      }
      return response;
    },
  };
}

async function serve(t, pool, overrides = {}) {
  const config = loadAuthConfig({ ...authEnv, ...overrides }, 'test');
  const logs = [];
  const auth = createAuth({ pool, config });
  // These routes exist ONLY in this test module. Production imports no probes.
  for (const [path, check] of [
    ['/probe/authenticated', requireAuthenticated], ['/probe/student', requireStudent],
    ['/probe/verified', requireVerifiedStudent], ['/probe/admin', requireAdmin],
    ['/probe/restaurants/:restaurantId', requireRestaurantStaff()],
  ]) auth.router.get(path, auth.loadSession, check, (_req, res) => res.json({ allowed: true }));
  const app = createApp({ auth, checkReadiness: async () => true, reportError: (message) => logs.push(message) });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, config, logs, browser: () => browser(base, config.cookieName) };
}

async function registered(t, pool) {
  const fixture = await serve(t, pool);
  const client = fixture.browser();
  await client.bootstrap();
  const input = registration();
  assert.equal((await client.request('/auth/register', { method: 'POST', body: input })).status, 201);
  const login = await client.login(input.email);
  assert.equal(login.status, 200);
  const identity = (await login.json()).identity;
  return { ...fixture, client, input, identity };
}

test('PostgreSQL authentication, sessions and role enforcement', async (t) => {
  const database = await owned(process.env.KILOEATS_TEST_DATABASE_URL, 'test');
  const development = await owned(process.env.KILOEATS_SEED_TEST_DATABASE_URL, 'development');
  await migrate(database.client, database.config);
  await migrate(development.client, development.config);
  await seedDevelopment(development.client, development.config);
  const db = database.client;
  const pool = createPool(database.config);
  t.after(async () => { await pool.end(); await db.end(); await development.client.end(); });

  await t.test('registration creates an active, unverified student atomically with an Argon2id hash', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    assert.deepEqual(await (await client.request('/auth/me')).json(), { status: 'ready', role: 'guest' });
    await client.bootstrap();
    const input = registration();
    const response = await client.request('/auth/register', { method: 'POST', body: input });
    assert.equal(response.status, 201);
    assert.deepEqual(await response.json(), { status: 'registered' });
    const { rows: [row] } = await db.query(`SELECT u.*, p.campus_id, p.verification_status FROM users u JOIN student_profiles p ON p.user_id = u.id WHERE email = $1`, [input.email]);
    assert.equal(row.role, 'student');
    assert.equal(row.account_status, 'active');
    assert.equal(row.verification_status, 'not-submitted');
    assert.equal(row.email_verified_at, null);
    assert.equal(row.campus_id, 'aau-4k');
    assert.ok(row.password_hash.startsWith('$argon2id$'));
    assert.ok(await checkPassword(row.password_hash, password));
    assert.equal((await client.request('/auth/me')).status, 200);
    assert.equal((await (await client.request('/auth/me')).json()).role, 'guest');
    const duplicate = await client.request('/auth/register', { method: 'POST', body: { ...input, email: input.email.toUpperCase() } });
    assert.equal(duplicate.status, 409);
    assert.equal((await db.query('SELECT count(*) FROM users WHERE lower(email) = $1', [input.email])).rows[0].count, '1');
  });

  await t.test('invalid campus and privilege-bearing payloads cannot create or elevate accounts', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    await client.bootstrap();
    for (const body of [
      { ...registration(), campusId: 'not-a-campus' }, { ...registration(), role: 'admin' },
      { ...registration(), verificationStatus: 'verified' }, { ...registration(), memberships: [] },
      { ...registration(), accountStatus: 'active', emailVerified: true },
    ]) {
      assert.equal((await client.request('/auth/register', { method: 'POST', body })).status, 400);
      assert.equal((await db.query('SELECT count(*) FROM users WHERE email = $1', [body.email])).rows[0].count, '0');
    }
  });

  await t.test('profile insertion failure rolls back the user; logs/responses contain no password or hash', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    await client.bootstrap();
    const input = registration();
    await db.query(`CREATE FUNCTION public.fail_profile_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'Synthetic profile failure'; END $$;
      CREATE TRIGGER fail_profile_probe BEFORE INSERT ON public.student_profiles FOR EACH ROW EXECUTE FUNCTION public.fail_profile_probe()`);
    try {
      const response = await client.request('/auth/register', { method: 'POST', body: input });
      assert.equal(response.status, 500);
      const text = await response.text();
      assert.ok(!text.includes(password) && !text.includes('password_hash') && !text.includes('Synthetic profile failure'));
      assert.deepEqual(fixture.logs, ['Unexpected server error.']);
      assert.equal((await db.query('SELECT count(*) FROM users WHERE email = $1', [input.email])).rows[0].count, '0');
    } finally { await db.query('DROP TRIGGER fail_profile_probe ON student_profiles; DROP FUNCTION fail_profile_probe()'); }
  });

  await t.test('all auth mutations reject absent/untrusted origins and missing/wrong/session-mismatched CSRF', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    const other = fixture.browser();
    await client.bootstrap();
    await other.bootstrap();
    const before = (await db.query('SELECT count(*) FROM users')).rows[0].count;
    for (const path of ['/auth/register', '/auth/login', '/auth/logout']) {
      for (const options of [{ sendOrigin: false }, { headers: { Origin: 'https://untrusted.example.test' } },
        { headers: { 'X-CSRF-Token': '' } }, { headers: { 'X-CSRF-Token': other.state.csrf } }]) {
        const response = await client.request(path, { method: 'POST', body: path.endsWith('logout') ? {} : registration(), ...options });
        assert.equal(response.status, 403);
      }
    }
    assert.equal((await db.query('SELECT count(*) FROM users')).rows[0].count, before);
    const untrusted = await client.request('/auth/csrf', { headers: { Origin: 'https://untrusted.example.test' } });
    assert.equal(untrusted.status, 403);
    assert.equal(untrusted.headers.get('access-control-allow-origin'), null);
    const preflight = await client.request('/auth/login', { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  });

  await t.test('login failures are generic for wrong, unknown and disabled accounts', async (t) => {
    const { client, input, identity } = await registered(t, pool);
    const replies = [];
    replies.push(await (await client.login(input.email, 'synthetic wrong password')).json());
    replies.push(await (await client.login('nonexistent@example.test')).json());
    await db.query("UPDATE users SET account_status = 'disabled' WHERE id = $1", [identity.user.id]);
    await client.bootstrap();
    const disabled = await client.login(input.email);
    assert.equal(disabled.status, 401);
    replies.push(await disabled.json());
    assert.ok(replies.every((reply) => JSON.stringify(reply) === JSON.stringify(replies[0])));
    assert.deepEqual(replies[0], { error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } });
  });

  await t.test('login rotates anonymous and authenticated session IDs/CSRF; old IDs cannot authenticate', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    const bootstrap = await client.bootstrap();
    const cookie = bootstrap.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/); assert.match(cookie, /Path=\//);
    assert.ok(!cookie.includes('Secure') && !cookie.includes('Domain='));
    const old = { ...client.state };
    const input = registration();
    assert.equal((await client.request('/auth/register', { method: 'POST', body: input })).status, 201);
    const response = await client.login(input.email);
    assert.equal(response.status, 200);
    const first = { ...client.state };
    assert.ok(first.cookie !== old.cookie && first.csrf !== old.csrf);
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE token_hash = $1', [digest(old.cookie.split('=')[1])])).rows[0].count, '0');
    const stale = browser(fixture.base); stale.state.cookie = old.cookie;
    assert.equal((await (await stale.request('/auth/me')).json()).role, 'guest');
    assert.equal((await client.request('/auth/logout', { method: 'POST', body: {}, headers: { 'X-CSRF-Token': old.csrf } })).status, 403);
    assert.equal((await client.login(input.email)).status, 200);
    assert.ok(client.state.cookie !== first.cookie);
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE token_hash = $1', [digest(first.cookie.split('=')[1])])).rows[0].count, '0');
    const row = (await db.query('SELECT token_hash FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = $1)', [input.email])).rows[0];
    assert.ok(row.token_hash !== client.state.cookie.split('=')[1]);
    const identityText = await (await client.request('/auth/me')).text();
    assert.ok(!identityText.includes(password) && !identityText.includes('password_hash') && !identityText.includes('token_hash'));
  });

  await t.test('Secure cookie uses host prefix and no Domain attribute', async (t) => {
    const fixture = await serve(t, pool, { SESSION_COOKIE_SECURE: 'true' });
    const response = await fixture.browser().bootstrap();
    const cookie = response.headers.get('set-cookie');
    assert.ok(cookie.startsWith('__Host-kiloeats_session='));
    assert.match(cookie, /; Secure/); assert.match(cookie, /; HttpOnly/); assert.match(cookie, /; SameSite=Lax/);
    assert.ok(!cookie.includes('Domain='));
  });

  await t.test('concurrent login on one preauth session cannot mint two usable sessions', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser();
    await client.bootstrap();
    const input = registration();
    assert.equal((await client.request('/auth/register', { method: 'POST', body: input })).status, 201);
    const responses = await Promise.all([client.login(input.email), client.login(input.email)]);
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 403]);
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE user_id = (SELECT id FROM users WHERE email = $1)', [input.email])).rows[0].count, '1');
  });

  await t.test('idle and absolute expiry reject sessions, while idle renewal is clamped to absolute expiry', async (t) => {
    for (const expiry of ['idle', 'absolute']) {
      const { client } = await registered(t, pool);
      const hash = digest(client.state.cookie.split('=')[1]);
      await db.query(`UPDATE sessions SET created_at = now() - interval '9 hours', last_seen_at = now() - interval '2 hours',
        idle_expires_at = now() - interval '1 hour', absolute_expires_at = now() + $2 * interval '1 second' WHERE token_hash = $1`, [hash, expiry === 'absolute' ? -1800 : 3600]);
      assert.equal((await (await client.request('/auth/me')).json()).role, 'guest');
      assert.equal((await db.query('SELECT count(*) FROM sessions WHERE token_hash = $1', [hash])).rows[0].count, '0');
    }
    const { client } = await registered(t, pool);
    const hash = digest(client.state.cookie.split('=')[1]);
    await db.query("UPDATE sessions SET absolute_expires_at = now() + interval '5 minutes', idle_expires_at = now() + interval '1 minute' WHERE token_hash = $1", [hash]);
    assert.equal((await client.request('/auth/probe/student')).status, 200);
    const row = (await db.query('SELECT idle_expires_at = absolute_expires_at AS clamped FROM sessions WHERE token_hash = $1', [hash])).rows[0];
    assert.equal(row.clamped, true);
  });

  await t.test('logout revokes persisted session; disabled accounts lose existing access', async (t) => {
    const first = await registered(t, pool);
    const old = first.client.state.cookie;
    const response = await first.client.request('/auth/logout', { method: 'POST', body: {} });
    assert.equal(response.status, 204);
    assert.match(response.headers.get('set-cookie'), /Expires=Thu, 01 Jan 1970/);
    const stale = browser(first.base); stale.state.cookie = old;
    assert.equal((await stale.request('/auth/probe/authenticated')).status, 401);
    const second = await registered(t, pool);
    const activeCookie = second.client.state.cookie;
    await db.query("UPDATE users SET account_status = 'disabled' WHERE id = $1", [second.identity.user.id]);
    assert.equal((await second.client.request('/auth/probe/student')).status, 401);
    await db.query("UPDATE users SET account_status = 'active' WHERE id = $1", [second.identity.user.id]);
    second.client.state.cookie = activeCookie;
    assert.equal((await second.client.request('/auth/probe/student')).status, 401);
  });

  await t.test('student and verified checks follow current database state and ignore client claims', async (t) => {
    const { client, identity } = await registered(t, pool);
    assert.equal((await client.request('/auth/probe/student')).status, 200);
    assert.equal((await client.request('/auth/probe/verified', { headers: { 'X-Role': 'admin', 'X-Verification': 'verified' } })).status, 403);
    assert.equal((await client.request('/auth/probe/admin')).status, 403);
    await db.query("UPDATE student_profiles SET verification_status = 'verified' WHERE user_id = $1", [identity.user.id]);
    assert.equal((await client.request('/auth/probe/verified')).status, 200);
    assert.equal((await (await client.request('/auth/me')).json()).emailVerified, false);
    await db.query("UPDATE student_profiles SET verification_status = 'rejected' WHERE user_id = $1", [identity.user.id]);
    assert.equal((await client.request('/auth/probe/verified')).status, 403);
  });

  await t.test('disable/reactivation and password changes revoke all sessions, including dormant ones', async (t) => {
    const fixture = await registered(t, pool);
    const another = fixture.browser(); await another.bootstrap();
    assert.equal((await another.login(fixture.input.email)).status, 200);
    const saved = [fixture.client.state.cookie, another.state.cookie];
    await db.query("UPDATE users SET account_status = 'disabled' WHERE id = $1", [fixture.identity.user.id]);
    await db.query("UPDATE users SET account_status = 'active' WHERE id = $1", [fixture.identity.user.id]);
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE user_id = $1', [fixture.identity.user.id])).rows[0].count, '0');
    for (const cookie of saved) {
      const dormant = fixture.browser(); dormant.state.cookie = cookie;
      assert.equal((await dormant.request('/auth/probe/student')).status, 401);
    }
    await another.bootstrap();
    assert.equal((await another.login(fixture.input.email)).status, 200);
    const { hashPassword } = await import('../src/auth/passwords.js');
    await db.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await hashPassword('Changed synthetic password 2026'), fixture.identity.user.id]);
    assert.equal((await another.request('/auth/probe/student')).status, 401);
  });

  await t.test('privileged provisioning and restaurant-specific guards enforce current permissions', async (t) => {
    const fixture = await serve(t, pool);
    const a = randomUUID(), b = randomUUID();
    await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic A','approved'),($2,'Synthetic B','approved')", [a, b]);
    const staffEmail = `staff-${randomUUID()}@example.test`;
    const staff = await provisionAccount(db, database.config, { action: 'create-staff', name: 'Synthetic Staff', email: staffEmail, password, restaurantId: a });
    const adminEmail = `admin-${randomUUID()}@example.test`;
    const admin = await provisionAccount(db, database.config, { action: 'create-admin', name: 'Synthetic Admin', email: adminEmail, password });
    const staffBrowser = fixture.browser(); await staffBrowser.bootstrap();
    assert.equal((await staffBrowser.login(staffEmail)).status, 200);
    assert.equal((await staffBrowser.request(`/auth/probe/restaurants/${a}`)).status, 200);
    assert.equal((await staffBrowser.request(`/auth/probe/restaurants/${b}`)).status, 403);
    assert.equal((await staffBrowser.request('/auth/probe/admin')).status, 403);
    assert.equal((await staffBrowser.request('/auth/probe/student')).status, 403);
    await provisionAccount(db, database.config, { action: 'assign-staff', userId: staff.userId, restaurantId: b });
    assert.equal((await staffBrowser.request(`/auth/probe/restaurants/${b}`)).status, 200);
    const multiple = await (await staffBrowser.request('/auth/me')).json();
    assert.equal(multiple.memberships.length, 2);
    assert.equal(multiple.restaurantId, undefined);
    await db.query("UPDATE restaurant_staff_memberships SET approval_status = 'rejected' WHERE user_id = $1 AND restaurant_id = $2", [staff.userId, a]);
    assert.equal((await staffBrowser.request(`/auth/probe/restaurants/${a}`)).status, 403);
    await db.query("UPDATE restaurants SET approval_status = 'pending' WHERE id = $1", [b]);
    assert.equal((await staffBrowser.request(`/auth/probe/restaurants/${b}`)).status, 403);
    const adminBrowser = fixture.browser(); await adminBrowser.bootstrap();
    assert.equal((await adminBrowser.login(adminEmail)).status, 200);
    assert.equal((await adminBrowser.request('/auth/probe/admin')).status, 200);
    assert.equal((await adminBrowser.request(`/auth/probe/restaurants/${a}`)).status, 403);
    await db.query("UPDATE users SET role = 'restaurant-staff' WHERE id = $1", [admin.userId]);
    assert.equal((await adminBrowser.request('/auth/probe/admin')).status, 403);
    const guest = fixture.browser();
    for (const path of ['/authenticated', '/student', '/verified', '/admin', `/restaurants/${a}`]) assert.equal((await guest.request('/auth/probe' + path)).status, 401);
  });

  await t.test('provisioning preserves disabled seeds and rolls back unsupported restaurant assignment', async () => {
    const before = (await development.client.query('SELECT id,email,role,account_status,password_hash FROM users ORDER BY id')).rows;
    await assert.rejects(() => provisionAccount(development.client, development.config, { action: 'create-admin', name: 'Synthetic collision', email: 'student.one@example.test', password }));
    await assert.rejects(() => provisionAccount(development.client, development.config, { action: 'assign-staff', userId: '14000000-0000-4000-8000-000000000003', restaurantId: '14000000-0000-4000-8000-000000000101' }));
    const email = `rollback-${randomUUID()}@example.test`;
    await assert.rejects(() => provisionAccount(development.client, development.config, { action: 'create-staff', name: 'Synthetic rollback', email, password, restaurantId: randomUUID() }));
    assert.equal((await development.client.query('SELECT count(*) FROM users WHERE email = $1', [email])).rows[0].count, '0');
    assert.deepEqual((await development.client.query('SELECT id,email,role,account_status,password_hash FROM users ORDER BY id')).rows, before);
  });

  await t.test('login and registration are bounded; proxy headers do not bypass local IP limits', async (t) => {
    const fixture = await serve(t, pool);
    const client = fixture.browser(); await client.bootstrap();
    for (let i = 0; i < 10; i++) assert.equal((await client.login('rate-example@example.test')).status, 401);
    const limited = await client.request('/auth/login', { method: 'POST', body: { email: 'rate-example@example.test', password }, headers: { 'X-Forwarded-For': '192.0.2.123' } });
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get('retry-after'));
    for (let i = 0; i < 5; i++) assert.equal((await client.request('/auth/register', { method: 'POST', body: { ...registration(), role: 'admin' } })).status, 400);
    assert.equal((await client.request('/auth/register', { method: 'POST', body: registration() })).status, 429);
  });

  await t.test('server sessions survive actual Node server restarts; test routes are absent from the server', async (t) => {
    const existing = await registered(t, pool);
    for (let restart = 0; restart < 2; restart++) {
      const port = await freePort();
      const child = spawn(process.execPath, ['src/server.js'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: {
        ...process.env, ...authEnv, NODE_ENV: 'test', PORT: String(port), HOST: '127.0.0.1', DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL,
      } });
      let output = '';
      child.stdout.on('data', (data) => { output += data; }); child.stderr.on('data', (data) => { output += data; });
      try {
        await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('Server failed to start.'); }),
          new Promise((_, reject) => { const timeout = setTimeout(() => reject(new Error('Server startup timed out.')), 5000); timeout.unref(); })]);
        const browserAfterRestart = browser(`http://127.0.0.1:${port}`);
        browserAfterRestart.state.cookie = existing.client.state.cookie;
        const identity = await (await browserAfterRestart.request('/auth/me')).json();
        assert.equal(identity.user.id, existing.identity.user.id);
        assert.equal((await browserAfterRestart.request('/auth/probe/admin')).status, 404);
        assert.ok(!output.includes(password) && !output.includes('postgresql://') && !output.includes('password_hash'));
      } finally { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; } }
    }
  });

  await t.test('bounded cleanup command removes expired sessions and preserves valid ones', async () => {
    const config = loadAuthConfig(authEnv, 'test');
    const expired = await insertSession(pool, config);
    const valid = await insertSession(pool, config);
    await db.query(`UPDATE sessions SET created_at = now() - interval '1 hour', last_seen_at = now() - interval '1 hour',
      idle_expires_at = now() - interval '30 minutes', absolute_expires_at = now() - interval '30 minutes' WHERE token_hash = $1`, [expired.row.token_hash]);
    const result = spawnSync(process.execPath, ['scripts/prune-sessions.js'], { encoding: 'utf8', windowsHide: true,
      env: { ...process.env, NODE_ENV: 'test', DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE token_hash = $1', [expired.row.token_hash])).rows[0].count, '0');
    assert.equal((await db.query('SELECT count(*) FROM sessions WHERE token_hash = $1', [valid.row.token_hash])).rows[0].count, '1');
  });
});
