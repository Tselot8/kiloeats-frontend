import { runDatabaseCommand } from './cli.js';
import { seedDevelopment } from '../src/migrations.js';

await runDatabaseCommand(async (client, config) => {
  await seedDevelopment(client, config);
  console.log('Synthetic development seed complete. Existing records preserved; no login credentials created.');
}, { seed: true });
