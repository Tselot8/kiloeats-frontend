import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { assertMutableDatabase, assertConnectedDatabase } from './config.js';

const directory = new URL('../migrations/', import.meta.url);
const lock = 149771032;
export class DatabaseSetupError extends Error {}

export async function loadMigrations() {
  const names = (await readdir(directory)).filter((name) => name.endsWith('.sql')).sort();
  if (!names.length) throw new DatabaseSetupError('No SQL migrations found. Restore the migration files.');
  return Promise.all(names.map(async (name, index) => {
    if (!/^\d{3}_[a-z0-9_]+\.sql$/.test(name) || Number(name.slice(0, 3)) !== index + 1) throw new DatabaseSetupError('Migration sequence is invalid.');
    const sql = (await readFile(new URL(name, directory), 'utf8')).replace(/\r\n/g, '\n');
    return { version: index + 1, name, sql, checksum: createHash('sha256').update(sql).digest('hex') };
  }));
}

async function appliedMigrations(client) {
  const { rows: [exists] } = await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS present");
  if (!exists.present) return null;
  return (await client.query('SELECT version, name, checksum FROM public.schema_migrations ORDER BY version')).rows;
}

function validateHistory(applied, migrations) {
  for (const [index, row] of applied.entries()) {
    const file = migrations[index];
    if (!file || row.version !== file.version || row.name !== file.name || row.checksum !== file.checksum) {
      throw new DatabaseSetupError('Applied migration history differs from the SQL files. Restore the original files; do not edit applied migrations.');
    }
  }
}

export async function migrationStatus(client, migrations = null) {
  const files = migrations ?? await loadMigrations();
  const applied = await appliedMigrations(client);
  validateHistory(applied || [], files);
  return { applied: applied?.length || 0, total: files.length, current: applied !== null && applied.length === files.length };
}

export async function databaseReady(pool) {
  const client = await pool.connect();
  try { return (await migrationStatus(client)).current; }
  finally { client.release(); }
}

export async function migrate(client, config, migrations = null) {
  assertMutableDatabase(config);
  await assertConnectedDatabase(client, config);
  const files = migrations ?? await loadMigrations();
  const { rows: [{ acquired }] } = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [lock]);
  if (!acquired) throw new DatabaseSetupError('Another setup command is running. Try again after it finishes.');
  try {
    const applied = await appliedMigrations(client);
    if (applied === null) {
      const { rows: [{ occupied }] } = await client.query(`SELECT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg_toast%' AND n.nspname NOT LIKE 'pg_temp%'
      ) AS occupied`);
      if (occupied) throw new DatabaseSetupError('Refusing an unmanaged non-empty database. Create a fresh local KiloEats database.');
      await client.query(`CREATE TABLE public.schema_migrations (
        version integer PRIMARY KEY CHECK (version > 0), name text NOT NULL UNIQUE,
        checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
      )`);
    }
    validateHistory(applied || [], files);
    const pending = files.slice(applied?.length || 0);
    for (const file of pending) {
      await client.query('BEGIN');
      try {
        await client.query(file.sql);
        await client.query('INSERT INTO public.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)', [file.version, file.name, file.checksum]);
        await client.query('COMMIT');
      } catch (error) { await client.query('ROLLBACK'); throw error; }
    }
    return { applied: pending.map((file) => file.name), total: files.length };
  } finally { await client.query('SELECT pg_advisory_unlock($1)', [lock]); }
}

export async function seedDevelopment(client, config) {
  assertMutableDatabase(config, { seed: true });
  await assertConnectedDatabase(client, config);
  const { rows: [{ acquired }] } = await client.query('SELECT pg_try_advisory_lock($1) AS acquired', [lock]);
  if (!acquired) throw new DatabaseSetupError('Another setup command is running.');
  try {
    if (!(await migrationStatus(client)).current) throw new DatabaseSetupError('Apply all migrations before seeding.');
    await client.query('BEGIN');
    try {
      const sql = await readFile(new URL('../seeds/development.sql', import.meta.url), 'utf8');
      await client.query(sql);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; }
  } finally { await client.query('SELECT pg_advisory_unlock($1)', [lock]); }
}
