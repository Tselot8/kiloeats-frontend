import { runDatabaseCommand } from './cli.js';

await runDatabaseCommand(async (client) => {
  const result = await client.query(`DELETE FROM public.sessions WHERE token_hash IN (
    SELECT token_hash FROM public.sessions WHERE idle_expires_at <= now() OR absolute_expires_at <= now() LIMIT 1000
  )`);
  console.log(`Removed ${result.rowCount} expired sessions (at most 1000 per run).`);
});
