import process from 'node:process';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { createAuth } from '../src/auth/http.js';
import { createApp } from '../src/app.js';
import { createProfileRouter } from '../src/restaurants/profile.js';
import { provisionAccount } from '../src/auth/provision.js';
import { hashPassword } from '../src/auth/passwords.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';

const origin = 'http://localhost:5173', password = 'Synthetic profile password 2026';
const a = '17000000-0000-4000-8000-000000000001', b = '17000000-0000-4000-8000-000000000002';
const fields = { name: 'Synthetic Kitchen', email: 'kitchen@example.test', location: 'Synthetic campus entrance', openingHours: 'Mon–Fri 09:00–17:00', cuisineType: 'Ethiopian' };
const path = (id) => `/api/restaurants/${id}/profile`;
function browser(base) {
  let cookie = '', csrf = '';
  return {
    async request(url, { method = 'GET', body, headers = {} } = {}) {
      const response = await fetch(base + url, { method, headers: { Connection: 'close', Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(['POST', 'PATCH'].includes(method) ? { 'X-CSRF-Token': csrf } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0];
      return response;
    },
    async login(email) {
      const proof = await this.request('/auth/csrf'); assert.equal(proof.status, 200); csrf = (await proof.json()).csrfToken;
      const response = await this.request('/auth/login', { method: 'POST', body: { email, password } });
      assert.equal(response.status, 200); const data = await response.json(); csrf = data.csrfToken; return data.identity;
    },
    cookie: () => cookie,
  };
}

test('PostgreSQL-backed restaurant profile ownership and persistence', async (t) => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL });
  const token = process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db, token, `kiloeats-disposable:${token}`);
  const db = new pg.Client(config.db); await db.connect();
  const marker = (await db.query("SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = current_database()")).rows[0].comment;
  assertDisposableTarget(config.db, token, marker);
  await migrate(db, config);
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic A','approved'),($2,'Synthetic B','approved')", [a, b]);
  const staff = await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Staff A', email: 'profile.staff.a@example.test', password, restaurantId: a });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Staff B', email: 'profile.staff.b@example.test', password, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-admin', name: 'Synthetic Admin', email: 'profile.admin@example.test', password });
  const student = (await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ('profile.student@example.test','Synthetic Student','student','active',$1) RETURNING id", [await hashPassword(password)])).rows[0];
  await db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')", [student.id]);
  const pool = createPool(config), logs = [];
  const authConfig = loadAuthConfig({ TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' }, 'test');
  const auth = createAuth({ pool, config: authConfig });
  const server = createApp({ auth, profiles: createProfileRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true,
    reportError: (message) => logs.push(message) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await pool.end(); await db.end(); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const staffA = browser(base), staffB = browser(base);
  await staffA.login('profile.staff.a@example.test'); await staffB.login('profile.staff.b@example.test');
  let current;

  await t.test('authorized reads have one explicit envelope and preserve missing values', async () => {
    const response = await staffA.request(path(a)); assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { profile: { id: a, version: 1, name: 'Synthetic A', email: '', location: '', openingHours: '', cuisineType: '' } });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  });
  await t.test('guests, students and admins cannot read or edit restaurant profiles', async () => {
    for (const [email, status] of [[null, 401], ['profile.student@example.test', 403], ['profile.admin@example.test', 403]]) {
      const client = browser(base); if (email) await client.login(email);
      for (const method of ['GET', 'PATCH']) {
        const response = await client.request(path(a), { method, ...(method === 'PATCH' ? { body: { version: 1, ...fields } } : {}) });
        assert.equal(response.status, status);
        assert.ok(!(await response.text()).includes('Synthetic A'));
      }
    }
  });
  await t.test('cross-restaurant read/write requests and malformed IDs are denied without leaking profiles', async () => {
    for (const [client, foreign] of [[staffA, b], [staffB, a], [staffA, 'not-a-uuid']]) {
      for (const method of ['GET', 'PATCH']) {
        const response = await client.request(path(foreign), { method, ...(method === 'PATCH' ? { body: { version: 1, ...fields } } : {}) });
        assert.equal(response.status, 403); assert.ok(!(await response.text()).includes('Synthetic B'));
      }
    }
  });
  await t.test('valid update returns the saved canonical profile with an incremented version', async () => {
    const response = await staffA.request(path(a), { method: 'PATCH', body: { version: 1, ...fields, name: ' Synthetic Kitchen ' } });
    assert.equal(response.status, 200); current = (await response.json()).profile;
    assert.deepEqual(current, { id: a, version: 2, ...fields });
    assert.deepEqual(await (await staffA.request(path(a))).json(), { profile: current });
  });
  await t.test('invalid and privileged updates cannot change version, approval, coverage or business data', async () => {
    for (const patch of [{ approvalStatus: 'approved' }, { ownerId: staff.userId }, { campusIds: ['aau-5k'] }, { id: b },
      { restaurant: fields }, { staffMemberships: [] }, { imageUrl: 'https://external.invalid/image.jpg' }, { email: 'bad' }, { name: 'x'.repeat(121) }, { location: null }]) {
      assert.equal((await staffA.request(path(a), { method: 'PATCH', body: { version: current.version, ...fields, ...patch } })).status, 400);
    }
    assert.deepEqual(await (await staffA.request(path(a))).json(), { profile: current });
    assert.equal((await db.query('SELECT approval_status FROM restaurants WHERE id = $1', [a])).rows[0].approval_status, 'approved');
    assert.equal((await db.query('SELECT count(*) FROM restaurant_campuses WHERE restaurant_id = $1', [a])).rows[0].count, '0');
  });
  await t.test('PATCH requires current CSRF proof and trusted origin; preflight is exact and credentialed', async () => {
    for (const headers of [{ 'X-CSRF-Token': '' }, { 'X-CSRF-Token': 'x'.repeat(43) }, { Origin: '' }, { Origin: 'https://external.invalid' }]) {
      assert.equal((await staffA.request(path(a), { method: 'PATCH', body: { version: current.version, ...fields }, headers })).status, 403);
    }
    const response = await staffA.request(path(a), { method: 'OPTIONS', headers: { 'Access-Control-Request-Method': 'PATCH', 'Access-Control-Request-Headers': 'content-type,x-csrf-token' } });
    assert.equal(response.status, 204); assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-methods'), 'GET, PATCH');
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
  });
  await t.test('stale/concurrent updates have one winner; the loser cannot overwrite it', async () => {
    const body = { version: current.version, ...fields };
    const replies = await Promise.all([staffA.request(path(a), { method: 'PATCH', body: { ...body, location: 'Synthetic winner one' } }),
      staffA.request(path(a), { method: 'PATCH', body: { ...body, location: 'Synthetic winner two' } })]);
    assert.deepEqual(replies.map((response) => response.status).sort(), [200, 409]);
    current = (await (await staffA.request(path(a))).json()).profile;
    assert.equal(current.version, body.version + 1);
    assert.equal((await staffA.request(path(a), { method: 'PATCH', body })).status, 409);
  });
  await t.test('profile writes roll back fields and version if a database operation fails', async () => {
    await db.query(`CREATE FUNCTION public.fail_profile_update_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      RAISE EXCEPTION 'Synthetic rollback probe'; END $$;
      CREATE TRIGGER fail_profile_update_probe AFTER UPDATE ON restaurants FOR EACH ROW EXECUTE FUNCTION public.fail_profile_update_probe()`);
    try {
      const response = await staffA.request(path(a), { method: 'PATCH', body: { version: current.version, ...fields, location: 'Synthetic rolled-back value' } });
      assert.equal(response.status, 500); assert.ok(!(await response.text()).includes('Synthetic rollback probe'));
    } finally { await db.query('DROP TRIGGER fail_profile_update_probe ON restaurants; DROP FUNCTION fail_profile_update_probe()'); }
    assert.deepEqual(await (await staffA.request(path(a))).json(), { profile: current });
    assert.deepEqual(logs, ['Unexpected server error.']);
  });
  await t.test('revoked membership, pending restaurant and disabled accounts lose read/write access', async () => {
    for (const state of ['membership', 'restaurant', 'account']) {
      if (state === 'membership') await db.query("UPDATE restaurant_staff_memberships SET approval_status = 'rejected' WHERE user_id = $1", [staff.userId]);
      if (state === 'restaurant') await db.query("UPDATE restaurants SET approval_status = 'pending' WHERE id = $1", [a]);
      if (state === 'account') await db.query("UPDATE users SET account_status = 'disabled' WHERE id = $1", [staff.userId]);
      for (const method of ['GET', 'PATCH']) assert.equal((await staffA.request(path(a), { method, ...(method === 'PATCH' ? { body: { version: current.version, ...fields } } : {}) })).status, state === 'account' ? 401 : 403);
      if (state === 'membership') await db.query("UPDATE restaurant_staff_memberships SET approval_status = 'approved' WHERE user_id = $1", [staff.userId]);
      if (state === 'restaurant') await db.query("UPDATE restaurants SET approval_status = 'approved' WHERE id = $1", [a]);
      if (state === 'account') { await db.query("UPDATE users SET account_status = 'active' WHERE id = $1", [staff.userId]); await staffA.login('profile.staff.a@example.test'); }
    }
  });
  await t.test('membership is checked again inside the write transaction after a concurrent revocation', async () => {
    const locker = await pool.connect();
    await locker.query('BEGIN'); await locker.query('SELECT id FROM restaurants WHERE id = $1 FOR UPDATE', [a]);
    const pending = staffA.request(path(a), { method: 'PATCH', body: { version: current.version, ...fields } });
    try {
      let blocked = false;
      const deadline = Date.now() + 1800;
      while (Date.now() < deadline) {
        blocked = (await db.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'SELECT id, name,%FROM public.restaurants%') AS blocked")).rows[0].blocked;
        if (blocked) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      assert.equal(blocked, true, 'Profile transaction reached the locked restaurant.');
      await db.query("UPDATE restaurant_staff_memberships SET approval_status = 'rejected' WHERE user_id = $1 AND restaurant_id = $2", [staff.userId, a]);
    } finally { await locker.query('ROLLBACK'); locker.release(); }
    assert.equal((await pending).status, 403);
    await db.query("UPDATE restaurant_staff_memberships SET approval_status = 'approved' WHERE user_id = $1 AND restaurant_id = $2", [staff.userId, a]);
    assert.deepEqual(await (await staffA.request(path(a))).json(), { profile: current });
  });
  await t.test('stored profiles survive actual Node server restarts with the persisted session', async () => {
    for (let restart = 0; restart < 2; restart++) {
      const port = await freePort();
      const child = spawn(process.execPath, ['src/server.js'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
        NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL,
        TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' } });
      try {
        await Promise.race([once(child.stdout, 'data'), once(child, 'exit').then(() => { throw new Error('Server startup failed.'); }),
          new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('Server startup timed out.')), 5000); timer.unref(); })]);
        const response = await fetch(`http://127.0.0.1:${port}${path(a)}`, { headers: { Cookie: staffA.cookie(), Origin: origin, Connection: 'close' } });
        assert.equal(response.status, 200); assert.deepEqual(await response.json(), { profile: current });
      } finally { if (child.exitCode === null) { const exited = once(child, 'exit'); child.kill(); await exited; } }
    }
  });
});
