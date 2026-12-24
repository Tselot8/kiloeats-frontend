import process from 'node:process';
import { spawnSync } from 'node:child_process';

for (const args of [
  ['--test', 'test/config.test.js', 'test/http.test.js', 'test/safety.test.js', 'test/auth.test.js', 'test/profile.test.js', 'test/menu.test.js', 'test/catalog.test.js', 'test/admin-restaurants.test.js', 'test/verification.test.js', 'test/delivery.test.js', 'test/order-submission.test.js', 'test/restaurant-orders.test.js', 'test/student-history.test.js'],
  ['scripts/test-db.js'],
]) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit', windowsHide: true });
  if (result.error || result.status !== 0) { process.exitCode = 1; break; }
}
