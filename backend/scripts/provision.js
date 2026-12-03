import process from 'node:process';
import { createInterface } from 'node:readline/promises';
import { runDatabaseCommand } from './cli.js';
import { secretPrompt } from './secure-prompt.js';
import { provisionAccount } from '../src/auth/provision.js';

try {
  if (process.argv.length !== 2 || !process.stdin.isTTY || !process.stdout.isTTY) throw new Error('Use an interactive terminal with no command-line arguments.');
  const reader = createInterface({ input: process.stdin, output: process.stdout });
  const input = {};
  try {
    input.action = (await reader.question('Action (create-admin, create-staff, assign-staff): ')).trim();
    if (!['create-admin', 'create-staff', 'assign-staff'].includes(input.action)) throw new Error('Unknown action.');
    if (input.action === 'assign-staff') input.userId = (await reader.question('Existing active staff UUID: ')).trim();
    else {
      input.name = await reader.question('Display name: ');
      input.email = await reader.question('Email: ');
    }
    if (input.action !== 'create-admin') input.restaurantId = (await reader.question(input.action === 'create-staff'
      ? 'Approved restaurant UUID (blank creates unassigned staff): ' : 'Approved restaurant UUID: ')).trim();
    if (await reader.question('Type PROVISION LOCAL ACCESS to confirm: ') !== 'PROVISION LOCAL ACCESS') throw new Error('Cancelled.');
  } finally { reader.close(); }
  try {
    if (input.action !== 'assign-staff') {
      input.password = await secretPrompt('New password (15–128 characters, hidden): ');
      const confirmation = await secretPrompt('Confirm password (hidden): ');
      if (input.password !== confirmation) throw new Error('Passwords do not match.');
    }
    await runDatabaseCommand(async (client, config) => {
      const result = await provisionAccount(client, config, input);
      console.log(`Local provisioning complete. Account UUID: ${result.userId}`);
    });
  } finally { input.password = undefined; }
} catch {
  console.error('Provisioning cancelled or invalid input. Use a private terminal and follow the documented limits. No credentials are logged.');
  process.exitCode = 1;
}
