import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, assertMutableDatabase } from '../src/config.js';

const local = (extra = {}) => ({ DATABASE_URL: 'postgresql://local_user:synthetic-config-only@127.0.0.1:5432/kiloeats_dev', ...extra });

test('configuration is explicit, local, validated and independent of libpq defaults', () => {
  const config = loadConfig(local({ PGHOST: 'remote.invalid', PGDATABASE: 'postgres' }));
  assert.equal(config.db.host, '127.0.0.1');
  assert.equal(config.db.database, 'kiloeats_dev');
  assert.equal(config.db.ssl, false);
  assert.equal(config.port, 3001);
  assert.doesNotThrow(() => assertMutableDatabase(config));
});

test('invalid/missing values fail without reflecting credentials', () => {
  for (const input of [
    {}, local({ PORT: '0' }), local({ PORT: 'abc' }), local({ HOST: '0.0.0.0' }), local({ NODE_ENV: 'unknown' }),
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@remote.invalid/kiloeats_dev' },
    { DATABASE_URL: 'postgres://YOUR_LOCAL_USER:YOUR_LOCAL_PASSWORD@localhost/kiloeats_dev' },
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@localhost/postgres' },
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@localhost/template1' },
    { DATABASE_URL: 'postgres://user@localhost/kiloeats_dev' },
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@localhost/kiloeats_dev?host=remote.invalid' },
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@localhost/kiloeats_dev#fragment' },
    { DATABASE_URL: 'postgres://user:secret-do-not-reflect@localhost/not/a/database' },
  ]) {
    assert.throws(() => loadConfig(input), (error) => !error.message.includes('secret-do-not-reflect') && error.message.includes('Invalid or missing'));
  }
});

test('mutations require named dev/test databases; seed cannot run in test/production', () => {
  assert.throws(() => assertMutableDatabase(loadConfig(local({ NODE_ENV: 'production' }))));
  assert.throws(() => assertMutableDatabase(loadConfig({ DATABASE_URL: 'postgres://u:p@localhost/another_database' })));
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: `postgres://u:p@localhost/kiloeats_test_${'a'.repeat(32)}` });
  assert.doesNotThrow(() => assertMutableDatabase(config));
  assert.throws(() => assertMutableDatabase(config, { seed: true }));
  assert.throws(() => assertMutableDatabase(loadConfig(local({ NODE_ENV: 'test' }))));
});
