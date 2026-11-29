import process from 'node:process';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApp } from '../src/app.js';

export async function serve(t, app) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

test('health is liveness only, readiness is independent; no backend feature endpoints', async (t) => {
  let ready = false;
  const base = await serve(t, createApp({ checkReadiness: async () => ready }));
  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: 'ok' });
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await fetch(`${base}/ready`)).status, 503);
  ready = true;
  assert.deepEqual(await (await fetch(`${base}/ready`)).json(), { status: 'ready' });
  for (const path of ['/unknown', '/login', '/users', '/orders']) assert.equal((await fetch(base + path)).status, 404);
});

test('database/parse errors expose no details and JSON body limits are enforced', async (t) => {
  const base = await serve(t, createApp({ checkReadiness: async () => { throw new Error('secret connection details'); } }));
  const response = await fetch(`${base}/ready`);
  assert.equal(response.status, 503);
  assert.equal(await response.text(), '{"status":"unavailable"}');
  const invalid = await fetch(`${base}/health`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{secret invalid' });
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), { error: { code: 'INVALID_JSON', message: 'Invalid JSON body.' } });
  const large = await fetch(`${base}/health`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: 'x'.repeat(9000) }) });
  assert.equal(large.status, 413);
});

test('server refuses missing configuration without logging inherited secrets', () => {
  const result = spawnSync(process.execPath, ['src/server.js'], { encoding: 'utf8', windowsHide: true,
    env: { ...process.env, DATABASE_URL: '', UNRELATED_SECRET: 'do-not-log-this' } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Invalid or missing DATABASE_URL/);
  assert.ok(!result.stderr.includes('do-not-log-this'));
});
