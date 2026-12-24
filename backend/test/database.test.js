import process from 'node:process';
import { spawnSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { migrate, migrationStatus, databaseReady, seedDevelopment, loadMigrations } from '../src/migrations.js';
import { createApp } from '../src/app.js';
import { createPool } from '../src/db.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';

// No default URL. Only the runner's newly created databases are accepted.
async function ownedClient(url, mode) {
  const config = loadConfig({ DATABASE_URL: url, NODE_ENV: mode });
  const token = process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db, token, `kiloeats-disposable:${token}`);
  const client = new pg.Client(config.db);
  await client.connect();
  try {
    const { rows: [row] } = await client.query(`SELECT host(inet_server_addr()) AS host,
      current_database() AS database, shobj_description(oid, 'pg_database') AS comment
      FROM pg_database WHERE datname = current_database()`);
    assertDisposableTarget(row, token, row.comment);
  } catch (error) { await client.end(); throw error; }
  return { client, config };
}

async function rejectQuery(client, sql, code) {
  await client.query('BEGIN');
  try { await assert.rejects(() => client.query(sql), (error) => error.code === code); }
  finally { await client.query('ROLLBACK'); }
}

async function httpServer(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('fresh disposable PostgreSQL foundations', async (t) => {
  const { client, config } = await ownedClient(process.env.KILOEATS_TEST_DATABASE_URL, 'test');
  const development = await ownedClient(process.env.KILOEATS_SEED_TEST_DATABASE_URL, 'development');
  const pool = createPool(config);
  t.after(async () => { await pool.end(); await client.end(); await development.client.end(); });

  await t.test('health starts before migrations, readiness requires current schema', async (t) => {
    const base = await httpServer(t, createApp({ checkReadiness: () => databaseReady(pool) }));
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/ready`)).status, 503);
    assert.deepEqual(await migrate(client, config), { applied: ['001_accounts_access.sql', '002_campuses.sql', '003_sessions.sql', '004_restaurant_profiles.sql', '005_restaurant_menu.sql', '006_admin_restaurant_access.sql', '007_student_verification.sql', '008_delivery_quotes.sql', '009_student_order_submission.sql', '010_restaurant_order_processing.sql', '011_student_history_cancellation.sql'], total: 11 });
    assert.equal((await fetch(`${base}/ready`)).status, 200);
  });

  await t.test('migration reruns are no-ops and the four campus IDs match the frontend', async () => {
    assert.deepEqual(await migrate(client, config), { applied: [], total: 11 });
    assert.deepEqual(await migrationStatus(client), { applied: 11, total: 11, current: true });
    const { rows } = await client.query('SELECT id, name FROM campuses ORDER BY id');
    assert.deepEqual(rows, [
      { id: 'aau-4k', name: 'AAU 4K' }, { id: 'aau-5k', name: 'AAU 5K' },
      { id: 'aau-6k', name: 'AAU 6K' }, { id: 'yared-music-school', name: 'Yared Music School' },
    ]);
  });

  await t.test('edited migration checksums are refused without applying anything', async () => {
    const files = await loadMigrations();
    files[0] = { ...files[0], checksum: 'changed' };
    await assert.rejects(() => migrate(client, config, files), /differs/);
    assert.equal((await migrationStatus(client)).current, true);
  });

  await t.test('readiness fails on migration-history drift and recovers after restoration', async () => {
    const original = (await client.query('SELECT checksum FROM schema_migrations WHERE version = 1')).rows[0].checksum;
    try {
      await client.query("UPDATE schema_migrations SET checksum = 'synthetic-drift-probe' WHERE version = 1");
      await assert.rejects(() => databaseReady(pool), /differs/);
    } finally { await client.query('UPDATE schema_migrations SET checksum = $1 WHERE version = 1', [original]); }
    assert.equal(await databaseReady(pool), true);
  });

  await t.test('concurrent migration attempts are rejected without waiting or changing data', async () => {
    const other = await ownedClient(process.env.KILOEATS_TEST_DATABASE_URL, 'test');
    await client.query('SELECT pg_advisory_lock($1)', [149771032]);
    try { await assert.rejects(() => migrate(other.client, other.config), /Another setup command/); }
    finally { await client.query('SELECT pg_advisory_unlock($1)', [149771032]); await other.client.end(); }
    assert.equal((await migrationStatus(client)).current, true);
  });

  await t.test('failed migration rolls back both DDL and version record', async () => {
    const files = await loadMigrations();
    files.push({ version: 12, name: '012_rollback_probe.sql', checksum: 'test-only',
      sql: 'CREATE TABLE public.rollback_probe (id integer); SELECT nonexistent_foundation_test_function();' });
    await assert.rejects(() => migrate(client, config, files), (error) => error.code === '42883');
    assert.equal((await client.query("SELECT to_regclass('public.rollback_probe') AS name")).rows[0].name, null);
    assert.equal((await migrationStatus(client)).applied, 11);
  });

  await t.test('unmanaged non-empty databases are refused with existing data untouched', async () => {
    await development.client.query('CREATE TABLE unrelated_probe (value text); INSERT INTO unrelated_probe VALUES (\'preserve\')');
    await assert.rejects(() => migrate(development.client, development.config), /unmanaged non-empty/);
    assert.equal((await development.client.query('SELECT value FROM unrelated_probe')).rows[0].value, 'preserve');
    assert.equal((await development.client.query("SELECT to_regclass('public.schema_migrations') AS name")).rows[0].name, null);
    // This probe is only in the run-token-marked disposable database.
    await development.client.query('DROP TABLE unrelated_probe');
  });

  await t.test('development seed is repeatable, synthetic, disabled and has no admin/passwords', async () => {
    await migrate(development.client, development.config);
    await seedDevelopment(development.client, development.config);
    await seedDevelopment(development.client, development.config);
    for (const [table, count] of [['users', 3], ['student_profiles', 2], ['restaurants', 2], ['restaurant_staff_memberships', 1], ['restaurant_campuses', 4]]) {
      assert.equal(Number((await development.client.query(`SELECT count(*) FROM ${table}`)).rows[0].count), count);
    }
    assert.equal((await development.client.query("SELECT count(*) FROM users WHERE password_hash IS NOT NULL OR account_status <> 'disabled' OR role = 'admin' OR email NOT LIKE '%@example.test'")).rows[0].count, '0');
    assert.equal((await development.client.query("SELECT count(*) FROM restaurants WHERE approval_status <> 'pending'")).rows[0].count, '0');
    assert.equal((await development.client.query("SELECT count(*) FROM restaurant_staff_memberships WHERE approval_status <> 'pending'")).rows[0].count, '0');
  });

  await t.test('seed reruns preserve edits and refuse unsafe identity collisions', async () => {
    await development.client.query("UPDATE users SET display_name = 'Edited synthetic display' WHERE email = 'student.one@example.test'");
    await seedDevelopment(development.client, development.config);
    assert.equal((await development.client.query("SELECT display_name FROM users WHERE email = 'student.one@example.test'")).rows[0].display_name, 'Edited synthetic display');
    await development.client.query('BEGIN');
    try {
      await development.client.query("UPDATE users SET password_hash = 'synthetic-test-not-a-real-hash' WHERE email = 'student.one@example.test'");
      // Seed itself owns a transaction; probe its SQL guard inside this test's
      // transaction
      // instead of nesting the public seed function's transaction.
      const { readFile } = await import('node:fs/promises');
      const sql = await readFile(new URL('../seeds/development.sql', import.meta.url), 'utf8');
      await assert.rejects(() => development.client.query(sql), /Synthetic seed identity collision/);
    } finally { await development.client.query('ROLLBACK'); }
  });

  await t.test('database commands work without logging connection details', () => {
    for (const [script, args] of [['scripts/migrate.js', []], ['scripts/migrate.js', ['--status']], ['scripts/seed.js', []]]) {
      const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', windowsHide: true,
        env: { ...process.env, NODE_ENV: 'development', DATABASE_URL: process.env.KILOEATS_SEED_TEST_DATABASE_URL } });
      assert.equal(result.status, 0, result.stderr);
      assert.ok(!result.stdout.includes(development.config.db.password));
      assert.ok(!result.stderr.includes(development.config.db.password));
    }
  });

  const studentId = '14000000-0000-4000-8000-000000000001';
  const staffId = '14000000-0000-4000-8000-000000000003';
  const restaurantId = '14000000-0000-4000-8000-000000000101';
  const db = development.client;
  await t.test('emails are unique ignoring case and active accounts require a stored hash', async () => {
    await rejectQuery(db, "INSERT INTO users(email, display_name, role) VALUES ('STUDENT.ONE@EXAMPLE.TEST','Synthetic','student')", '23505');
    await rejectQuery(db, `UPDATE users SET account_status = 'active' WHERE id = '${studentId}'`, '23514');
    await rejectQuery(db, `UPDATE users SET password_hash = '  ' WHERE id = '${studentId}'`, '23514');
  });

  await t.test('roles, account and verification statuses reject unsupported values', async () => {
    await rejectQuery(db, `UPDATE users SET role = 'owner' WHERE id = '${staffId}'`, '23514');
    await rejectQuery(db, `UPDATE users SET account_status = 'unknown' WHERE id = '${studentId}'`, '23514');
    await rejectQuery(db, `UPDATE student_profiles SET verification_status = 'email-only' WHERE user_id = '${studentId}'`, '23514');
    await rejectQuery(db, `UPDATE restaurants SET approval_status = 'active' WHERE id = '${restaurantId}'`, '23514');
    await rejectQuery(db, `UPDATE restaurant_staff_memberships SET approval_status = 'active' WHERE user_id = '${staffId}'`, '23514');
  });

  await t.test('student enrollment verification and email verification remain independent', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`UPDATE student_profiles SET verification_status = 'verified' WHERE user_id = '${studentId}'`);
      assert.equal((await db.query(`SELECT email_verified_at FROM users WHERE id = '${studentId}'`)).rows[0].email_verified_at, null);
      await db.query(`UPDATE student_profiles SET verification_status = 'not-submitted' WHERE user_id = '${studentId}'`);
      await db.query(`UPDATE users SET email_verified_at = now() WHERE id = '${studentId}'`);
      assert.equal((await db.query(`SELECT verification_status FROM student_profiles WHERE user_id = '${studentId}'`)).rows[0].verification_status, 'not-submitted');
    } finally { await db.query('ROLLBACK'); }
  });

  await t.test('foreign keys, role-consistent memberships and coverage uniqueness are enforced', async () => {
    await rejectQuery(db, `UPDATE student_profiles SET campus_id = 'unknown-campus' WHERE user_id = '${studentId}'`, '23503');
    await rejectQuery(db, `INSERT INTO student_profiles(user_id,campus_id) VALUES ('${staffId}','aau-4k')`, '23503');
    await rejectQuery(db, `INSERT INTO restaurant_staff_memberships(user_id,restaurant_id) VALUES ('${studentId}','${restaurantId}')`, '23503');
    await rejectQuery(db, `INSERT INTO restaurant_staff_memberships(user_id,restaurant_id) VALUES ('${staffId}','${restaurantId}')`, '23505');
    await rejectQuery(db, `INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ('${restaurantId}','aau-4k')`, '23505');
    await rejectQuery(db, `INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ('00000000-0000-4000-8000-000000000000','aau-4k')`, '23503');
    await rejectQuery(db, `DELETE FROM users WHERE id = '${studentId}'`, '23503');
    await rejectQuery(db, `DELETE FROM restaurants WHERE id = '${restaurantId}'`, '23503');
  });

  await t.test('server entry point starts against the disposable database', async () => {
    const port = await freePort();
    const child = spawn(process.execPath, ['src/server.js'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_ENV: 'test', HOST: '127.0.0.1', PORT: String(port), DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL,
        TRUSTED_ORIGINS: 'http://localhost:5173', SESSION_COOKIE_SECURE: 'false' } });
    try {
      const ready = once(child.stdout, 'data');
      const failure = once(child, 'exit').then(() => { throw new Error('Server exited before startup.'); });
      const timeout = AbortSignal.timeout(5000);
      await Promise.race([ready, failure, new Promise((_, reject) => timeout.addEventListener('abort', () => reject(new Error('Startup timed out.')), { once: true }))]);
      assert.equal((await fetch(`http://127.0.0.1:${port}/health`)).status, 200);
      assert.equal((await fetch(`http://127.0.0.1:${port}/ready`)).status, 200);
    } finally { const exited = once(child, 'exit'); child.kill(); await exited; }
  });

  await t.test('database-unavailable service retains liveness and reports readiness 503', async (t) => {
    const unavailable = createPool({ db: { ...config.db, port: await freePort(), connectionTimeoutMillis: 250 } });
    t.after(() => unavailable.end());
    const base = await httpServer(t, createApp({ checkReadiness: () => databaseReady(unavailable) }));
    assert.equal((await fetch(`${base}/health`)).status, 200);
    const response = await fetch(`${base}/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: 'unavailable' });
  });
});
