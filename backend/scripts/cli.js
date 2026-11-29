import process from 'node:process';
import pg from 'pg';
import { loadConfig, assertMutableDatabase, ConfigurationError } from '../src/config.js';
import { DatabaseSetupError } from '../src/migrations.js';

export async function runDatabaseCommand(operation, options = {}) {
  let client;
  try {
    const config = loadConfig();
    assertMutableDatabase(config, options);
    client = new pg.Client(config.db);
    await client.connect();
    await operation(client, config);
  } catch (error) {
    console.error(error instanceof ConfigurationError || error instanceof DatabaseSetupError
      ? error.message : 'Database command failed. Check local PostgreSQL, permissions and migration/seed files. Connection details are not logged.');
    process.exitCode = 1;
  } finally { if (client) await client.end(); }
}
