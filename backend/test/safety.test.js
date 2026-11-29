import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { assertOwnedDirectory, assertDisposableTarget } from '../scripts/disposable-postgres.js';

test('cleanup requires an exact owned direct child of the temporary directory', () => {
  const token = 'a'.repeat(32);
  assert.doesNotThrow(() => assertOwnedDirectory(join(tmpdir(), 'kiloeats-pg-example'), tmpdir(), token, token));
  for (const root of [tmpdir(), join(tmpdir(), 'other'), join(tmpdir(), 'nested', 'kiloeats-pg-example')]) {
    assert.throws(() => assertOwnedDirectory(root, tmpdir(), token, token));
  }
  assert.throws(() => assertOwnedDirectory(join(tmpdir(), 'kiloeats-pg-example'), tmpdir(), token, 'different owner'));
});

test('database tests require loopback, unique run name and matching database ownership marker', () => {
  const token = 'b'.repeat(32);
  const db = { host: '127.0.0.1', database: `kiloeats_test_${token}` };
  const marker = `kiloeats-disposable:${token}`;
  assert.doesNotThrow(() => assertDisposableTarget(db, token, marker));
  assert.throws(() => assertDisposableTarget({ ...db, host: 'remote.invalid' }, token, marker));
  assert.throws(() => assertDisposableTarget({ ...db, database: 'kiloeats_dev' }, token, marker));
  assert.throws(() => assertDisposableTarget(db, '', marker));
  assert.throws(() => assertDisposableTarget(db, token, 'not owned'));
});
