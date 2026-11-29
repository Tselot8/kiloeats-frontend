import process from 'node:process';
import { runDatabaseCommand } from './cli.js';
import { migrate, migrationStatus } from '../src/migrations.js';

await runDatabaseCommand(async (client, config) => {
  if (process.argv.includes('--status')) {
    const status = await migrationStatus(client);
    console.log(`Migrations: ${status.applied}/${status.total} applied; ${status.current ? 'current' : 'not ready'}.`);
  } else {
    const result = await migrate(client, config);
    console.log(`Applied ${result.applied.length} migration(s). ${result.total} total.`);
    for (const name of result.applied) console.log(name);
  }
});
