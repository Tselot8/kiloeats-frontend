import process from 'node:process';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadAuthConfig } from '../src/auth/config.js';
import { accountDetails } from '../src/auth/validation.js';
import { hashPassword, checkPassword, passwordWork } from '../src/auth/passwords.js';
import { readCookie, csrfMatches, cookieOptions } from '../src/auth/sessions.js';
import { AbuseProtection } from '../src/auth/abuse.js';
import { secretPrompt } from '../scripts/secure-prompt.js';

const env = { TRUSTED_ORIGINS: 'http://localhost:5173,http://127.0.0.1:3001', SESSION_COOKIE_SECURE: 'false' };
const input = { name: 'Synthetic Student', email: 'synthetic@example.test', password: 'Synthetic password only 15', campusId: 'aau-4k' };

test('auth configuration requires explicit trusted origins and cookie policy', () => {
  const config = loadAuthConfig(env, 'development');
  assert.equal(config.idleSeconds, 1800);
  assert.equal(config.absoluteSeconds, 28800);
  assert.equal(config.cookieName, 'kiloeats_session');
  for (const overrides of [{ TRUSTED_ORIGINS: '' }, { TRUSTED_ORIGINS: '*' }, { TRUSTED_ORIGINS: 'https://*.example.test' }, { TRUSTED_ORIGINS: 'null' },
    { TRUSTED_ORIGINS: 'http://remote.invalid' }, { TRUSTED_ORIGINS: 'http://localhost:5173/' },
    { TRUSTED_ORIGINS: 'https://user:secret@example.test' }, { SESSION_COOKIE_SECURE: 'maybe' },
    { SESSION_IDLE_SECONDS: '0' }, { SESSION_ABSOLUTE_SECONDS: '600' }]) {
    assert.throws(() => loadAuthConfig({ ...env, ...overrides }, 'development'));
  }
  assert.throws(() => loadAuthConfig(env, 'production'));
  const secure = loadAuthConfig({ TRUSTED_ORIGINS: 'https://app.example.test', SESSION_COOKIE_SECURE: 'true' }, 'production');
  assert.equal(secure.cookieName, '__Host-kiloeats_session');
  assert.deepEqual(cookieOptions(secure), { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
});

test('registration accepts only necessary fields; rejects all privilege-bearing or unknown fields', () => {
  assert.equal(accountDetails({ ...input, email: ' SYNTHETIC@EXAMPLE.TEST ' }, true).email, 'synthetic@example.test');
  for (const key of ['role', 'verification', 'verificationStatus', 'accountStatus', 'approved', 'restaurantId', 'memberships', 'confirmPassword', 'phone', '__protoField']) {
    assert.throws(() => accountDetails({ ...input, [key]: 'admin' }, true));
  }
  for (const changed of [{ name: '' }, { email: 'invalid' }, { password: 'short' }, { password: 'x'.repeat(129) }, { campusId: null }]) {
    assert.throws(() => accountDetails({ ...input, ...changed }, true));
  }
  const spaces = '  a long password with spaces  ';
  assert.equal(accountDetails({ ...input, password: spaces }, true).password, spaces);
  assert.doesNotThrow(() => accountDetails({ ...input, password: 'ኢ'.repeat(15) }, true));
  assert.throws(() => accountDetails([], true));
});

test('maintained Argon2id hashing uses unique salts and verifies without exposing credentials', async () => {
  const first = await hashPassword(input.password);
  const second = await hashPassword(input.password);
  assert.ok(first !== second);
  assert.ok(first.startsWith('$argon2id$v=19$m=19456,t=2,p=1$'));
  assert.ok(await checkPassword(first, input.password));
  assert.equal(await checkPassword(first, 'synthetic wrong password'), false);
  assert.equal(await checkPassword(null, 'synthetic wrong password'), false);
  assert.equal(await checkPassword('malformed', input.password), false);
});

test('expensive authentication work is bounded and capacity is released', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const running = Array.from({ length: 4 }, () => passwordWork(() => gate));
  await assert.rejects(() => passwordWork(async () => {}), (error) => error.code === 'AUTH_BUSY');
  release();
  await Promise.all(running);
  assert.equal(await passwordWork(async () => 'available'), 'available');
});

test('abuse buckets expire, have bounded storage and fail closed at capacity', () => {
  let now = 0;
  const abuse = new AbuseProtection({ now: () => now, maximumKeys: 2 });
  abuse.consume('one', 1, 1000);
  assert.throws(() => abuse.consume('one', 1, 1000), (error) => error.status === 429);
  abuse.consume('two', 1, 1000);
  assert.throws(() => abuse.consume('three', 1, 1000), (error) => error.status === 429);
  assert.equal(abuse.buckets.size, 2);
  now = 1000;
  assert.doesNotThrow(() => abuse.consume('three', 1, 1000));
  assert.equal(abuse.buckets.size, 1);
});

test('session cookie parsing rejects duplicates and malformed tokens; CSRF comparison is session-bound', () => {
  const raw = 'a'.repeat(43);
  assert.equal(readCookie(`other=x; kiloeats_session=${raw}`, 'kiloeats_session'), raw);
  for (const header of [`kiloeats_session=${raw}; kiloeats_session=${raw}`, 'kiloeats_session=bad', 'kiloeats_session=' + 'x'.repeat(5000)]) assert.equal(readCookie(header, 'kiloeats_session'), null);
  assert.ok(csrfMatches(raw, raw));
  assert.equal(csrfMatches(raw, 'b'.repeat(43)), false);
  assert.equal(csrfMatches(raw, ['a'.repeat(43)]), false);
});

test('private password prompt does not echo input and restores terminal modes', async () => {
  const terminal = new EventEmitter();
  terminal.isTTY = true;
  terminal.isRaw = false;
  terminal.setRawMode = (raw) => { terminal.isRaw = raw; };
  terminal.resume = terminal.pause = () => {};
  let output = '';
  const pending = secretPrompt('Hidden: ', terminal, { write: (text) => { output += text; } });
  terminal.emit('keypress', 'synthetic', {});
  terminal.emit('keypress', '', { name: 'backspace' });
  terminal.emit('keypress', '', { name: 'return' });
  assert.equal(await pending, 'syntheti');
  assert.equal(output, 'Hidden: \n');
  assert.equal(terminal.isRaw, false);
  const interrupted = secretPrompt('Hidden: ', terminal, { write() {} });
  terminal.emit('keypress', '', { name: 'c', ctrl: true });
  await assert.rejects(() => interrupted, /cancelled/);
  assert.equal(terminal.isRaw, false);
  const overflow = secretPrompt('Hidden: ', terminal, { write() {} });
  terminal.emit('keypress', 'x'.repeat(129), {});
  terminal.emit('keypress', '', { name: 'return' });
  await assert.rejects(() => overflow, /limit/);
});

test('provisioning rejects argv/non-interactive input before connecting or printing input', () => {
  const result = spawnSync(process.execPath, ['scripts/provision.js', '--unsupported'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1);
  assert.ok(!result.stderr.includes('--unsupported'));
  assert.ok(!result.stderr.includes('postgresql://'));
});
