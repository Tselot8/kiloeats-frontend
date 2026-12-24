import process from 'node:process';
import { spawnSync } from 'node:child_process';
import { createDisposablePostgres } from './disposable-postgres.js';

for (const file of ['test/database.test.js', 'test/auth-database.test.js', 'test/profile-database.test.js', 'test/menu-database.test.js', 'test/catalog-database.test.js', 'test/admin-restaurants-database.test.js', 'test/verification-database.test.js', 'test/delivery-database.test.js', 'test/order-submission-database.test.js', 'test/restaurant-orders-database.test.js', 'test/student-history-database.test.js']) {
  let cluster;
  try {
    cluster = await createDisposablePostgres();
    console.log('Testing a fresh disposable PostgreSQL cluster; configured application databases are ignored.');
    const result = spawnSync(process.execPath, ['--test', '--test-concurrency=1', file], {
      windowsHide: true, stdio: 'inherit', env: { ...process.env,
        KILOEATS_TEST_RUN_TOKEN: cluster.token,
        KILOEATS_TEST_DATABASE_URL: cluster.databases.test,
        KILOEATS_SEED_TEST_DATABASE_URL: cluster.databases.dev,
      },
    });
    if (result.error || result.status !== 0) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    if (cluster) {
      try { await cluster.cleanup(); console.log('Disposable PostgreSQL cluster stopped and removed.'); }
      catch { console.error('Unable to safely remove the temporary cluster; files retained. No other database was modified.'); process.exitCode = 1; }
    }
  }
  if (process.exitCode) break;
}
