import { createDeliveryRouter } from '../src/delivery/routes.js';
import { createVerificationRouter } from '../src/verification/routes.js';
import process from 'node:process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createDisposablePostgres, freePort } from '../scripts/disposable-postgres.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createAuth } from '../src/auth/http.js';
import { createRestaurantOrderRouter } from '../src/orders/restaurant.js';
import { createStudentOrderRouter } from '../src/orders/submission.js';
import { createApp } from '../src/app.js';
import { createProfileRouter } from '../src/restaurants/profile.js';
import { createMenuRouter } from '../src/restaurants/menu.js';
import { createPublicCatalogRouter } from '../src/public/catalog.js';
import { createAdminRestaurantRouter } from '../src/admin/restaurants.js';
import { provisionAccount } from '../src/auth/provision.js';

// FULL_STACK_AUTH_FIXTURE: this file is never imported by the application.
// Uses an existing, explicitly selected local Playwright tool, not an app dependency.
const password = 'Synthetic browser password 2026';
const output = process.env.KILOEATS_BROWSER_OUTPUT || await mkdtemp(join(tmpdir(), 'kiloeats-auth-browser-'));
const report = { checks: [], screenshots: [], externalRequests: [], pageErrors: [], overflow: [], writes: 0 };
const logs = [];
let cluster, pool, db, vite, browser, api, activePage;
const closeApi = async () => { if (api) { await new Promise((resolve) => api.close(resolve)); api = null; } };
try {
  if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH to an existing local playwright/index.mjs tool. No browser dependency is installed automatically.');
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
  const { createServer } = await import(new URL('../../node_modules/vite/dist/node/index.js', import.meta.url));
  cluster = await createDisposablePostgres();
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: cluster.databases.test });
  pool = createPool(config); db = await pool.connect();
  await migrate(db, config);
  const staffEmail = 'synthetic.staff@example.test', adminEmail = 'synthetic.admin@example.test';
  const restaurant = '16000000-0000-4000-8000-000000000101';
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Integration Kitchen','approved')", [restaurant]);
  await db.query("INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ($1,'aau-4k')", [restaurant]);
  await db.query("INSERT INTO restaurant_menu_items(restaurant_id,name,description,price_minor) VALUES ($1,'Synthetic Authentication Shiro','Synthetic chickpea stew',18029)", [restaurant]);
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Staff', email: staffEmail, password, restaurantId: restaurant });
  await provisionAccount(db, config, { action: 'create-admin', name: 'Synthetic Admin', email: adminEmail, password });
  const apiPort = await freePort(), frontPort = await freePort();
  const origin = `http://127.0.0.1:${frontPort}`;
  const authConfig = loadAuthConfig({ TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' }, 'test');
  const startApi = async () => {
    const auth = createAuth({ pool, config: authConfig });
    api = createApp({studentOrders:createStudentOrderRouter({pool,auth,config:authConfig}),restaurantOrders:createRestaurantOrderRouter({pool,auth,config:authConfig}), delivery:createDeliveryRouter({pool,auth,config:authConfig}), verification:createVerificationRouter({pool,auth,config:authConfig}), auth, profiles: createProfileRouter({ pool, auth, config: authConfig }), menus: createMenuRouter({ pool, auth, config: authConfig }), catalog: createPublicCatalogRouter({ pool, config: authConfig }), adminRestaurants: createAdminRestaurantRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true, reportError: (message) => logs.push(message) }).listen(apiPort, '127.0.0.1');
    await once(api, 'listening');
  };
  await startApi();
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), logLevel: 'silent', server: {
    host: '127.0.0.1', port: frontPort, strictPort: true,
    proxy: { '^/auth(?:/|$)': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false }, '^/api(?:/|$)': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } },
  } });
  await vite.listen();
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext();
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) {
      report.externalRequests.push({ origin: url.origin, path: url.pathname }); await route.abort();
    } else await route.continue();
  });
  const page = await context.newPage();
  activePage = page;
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('request', (request) => { if (request.method() === 'POST') report.writes++; });
  const visible = async (locator) => { await locator.first().waitFor({ state: 'visible', timeout: 15000 }); };
  const screenshot = async (name) => { await page.screenshot({ path: join(output, `${name}.png`), fullPage: true }); report.screenshots.push(`${name}.png`); };
  const overflow = async (name) => { assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow: ${name}`); report.overflow.push(name); };
  const login = async (email, value = password) => {
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(value);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
  };
  const logout = async () => {
    await page.getByRole('button', { name: 'Log out', exact: true }).click();
    await visible(page.getByRole('link', { name: 'Student signup', exact: true }));
  };
  const signup = async (width) => {
    await page.goto(origin + '/signup?returnTo=%2Fcart%3Fcampus%3Daau-4k');
    await page.getByLabel('Name', { exact: true }).fill(`Synthetic Student ${width}`);
    await page.getByLabel('Email', { exact: true }).fill(`synthetic.${width}@example.test`);
    await page.getByLabel('Campus', { exact: true }).selectOption('aau-4k');
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByLabel('Confirm password', { exact: true }).fill(password);
    assert.equal(await page.getByLabel('Phone number', { exact: true }).count(), 0);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await visible(page.getByText('Student account created.', { exact: false }));
    assert.equal((await page.evaluate(async () => (await fetch('/auth/me')).json())).role, 'guest');
  };
  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // Pick a catalog-backed restaurant link rather than inventing a fixture ID.
    await page.goto(origin + '/browse?campus=aau-4k');
    const menuLink = page.getByRole('link', { name: /View menu/ }).first();
    await menuLink.click();
    await page.getByRole('button', { name: /Add to cart:/ }).first().click();
    await visible(page.getByText('No order was placed.', { exact: false }));
    await visible(page.getByRole('link', { name: /Cart \(\d+\)/ }));
    const quantityBefore = await page.getByRole('link', { name: /Cart \(\d+\)/ }).textContent();
    await signup(width);
    await overflow(`signup-${width}`); if (width === 360 || width === 1440) await screenshot(`signup-${width}`);
    await page.getByRole('link', { name: 'Log in', exact: true }).last().click();
    await login(`synthetic.${width}@example.test`);
    await page.waitForURL(/\/cart\?campus=aau-4k/);
    await visible(page.getByRole('link', { name: quantityBefore, exact: true }));
    await overflow(`cart-${width}`); if (width === 360 || width === 1440) await screenshot(`cart-${width}`);
    await page.getByRole('link', { name: 'Account & verification', exact: true }).click();
    await visible(page.getByText('Not submitted', { exact: true }));
    assert.equal(await page.getByRole('button', { name: 'Request verification review' }).isEnabled(), true);
    await page.reload();
    await visible(page.getByRole('heading', { name: `Synthetic Student ${width}` }));
    await overflow(`account-${width}`); if (width === 360 || width === 1440) await screenshot(`account-${width}`);
    await page.keyboard.press('Tab');
    assert.ok(await page.evaluate(() => document.activeElement !== document.body));
    await logout();
    await visible(page.getByRole('link', { name: quantityBefore, exact: true }));
    report.checks.push(`registration/login/unverified/refresh/logout/cart retained ${width}px`);
  }
  await page.goto(origin + '/login');
  await login('synthetic.360@example.test', 'Synthetic wrong password');
  await visible(page.getByRole('alert').filter({ hasText: 'Email or password is incorrect.' }));
  assert.equal(await page.getByLabel('Password', { exact: true }).inputValue(), '');
  assert.equal(await page.getByLabel('Email', { exact: true }).inputValue(), 'synthetic.360@example.test');
  report.checks.push('invalid login retains email and clears password');

  let rejectedWrites = 0;
  await page.route('**/auth/login', async (route) => { rejectedWrites++; await route.continue({ headers: { ...route.request().headers(), 'x-csrf-token': 'z'.repeat(43) } }); });
  await login('synthetic.360@example.test');
  await visible(page.getByText('The security check was rejected.', { exact: false }));
  assert.equal(rejectedWrites, 1);
  await page.unroute('**/auth/login');
  report.checks.push('real backend CSRF rejection, no automatic write retry');
  await login('synthetic.360@example.test');
  await visible(page.getByRole('heading', { name: 'Account & verification' }));

  // Simulate expiry in this run's disposable DB, never a real account/database.
  await db.query(`UPDATE sessions SET created_at = now() - interval '2 hours', last_seen_at = now() - interval '1 hour',
    idle_expires_at = now() - interval '30 minutes' WHERE user_id = (SELECT id FROM users WHERE email = 'synthetic.360@example.test')`);
  await page.reload();
  await visible(page.getByRole('heading', { name: 'Log in required' }));
  assert.equal(await page.getByRole('heading', { name: 'Synthetic Student 360' }).count(), 0);
  report.checks.push('expired session clears cached account and fails closed');
  await page.goto(origin + '/login'); await login('synthetic.360@example.test');
  await visible(page.getByRole('heading', { name: 'Account & verification' }));
  await db.query("UPDATE users SET account_status = 'disabled' WHERE email = 'synthetic.360@example.test'");
  await page.reload();
  await visible(page.getByRole('heading', { name: 'Log in required' }));
  report.checks.push('revoked session clears cached account');
  await page.goto(origin + '/login'); await login('synthetic.390@example.test');
  await visible(page.getByRole('heading', { name: 'Synthetic Student 390' }));
  await closeApi();
  await page.reload();
  await visible(page.getByRole('heading', { name: 'Identity unavailable' }));
  assert.equal(await page.getByRole('heading', { name: 'Synthetic Student 390' }).count(), 0);
  await startApi();
  await page.getByRole('button', { name: 'Retry identity check' }).click();
  await visible(page.getByRole('heading', { name: 'Synthetic Student 390' }));
  report.checks.push('actual backend outage differs from guest and recovers read-only');
  await page.route('**/auth/me', (route) => route.fulfill({ json: { status: 'ready', role: 'admin' } }));
  // Trigger the identity read directly. Verification refresh can itself reload
  // identity before Playwright clicks the button, legitimately unmounting it.
  await page.reload();
  await visible(page.getByRole('heading', { name: 'Identity unavailable' }));
  await page.unroute('**/auth/me');
  await page.getByRole('button', { name: 'Retry identity check' }).click();
  await visible(page.getByRole('heading', { name: 'Synthetic Student 390' }));
  report.checks.push('intercepted malformed identity fails closed');
  let logoutWrites = 0;
  await page.route('**/auth/logout', async (route) => { logoutWrites++; await route.continue({ headers: { ...route.request().headers(), 'x-csrf-token': 'z'.repeat(43) } }); });
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await visible(page.getByText('Logout failed. Check your current session before trying again.', { exact: false }));
  assert.equal(logoutWrites, 1);
  await visible(page.getByRole('heading', { name: 'Synthetic Student 390' }));
  await page.unroute('**/auth/logout');
  report.checks.push('rejected logout retains current identity, failure feedback and no automatic retry');
  await db.query("UPDATE student_profiles SET verification_status = 'verified' WHERE user_id = (SELECT id FROM users WHERE email = 'synthetic.390@example.test')");
  await page.goto(origin + '/checkout');
  await visible(page.getByRole('heading', { name: 'Review delivery quote' }));
  assert.equal(await page.getByRole('heading',{name:'Recipient and handoff',exact:true}).count(),0);
  assert.equal((await db.query('SELECT count(*) FROM student_orders')).rows[0].count,'0');
  await page.goto(origin + '/student/orders');
  await visible(page.getByRole('heading', { name: 'Your orders',exact:true }));await visible(page.getByRole('heading',{name:'No orders yet',exact:true}));
  report.checks.push('real verified identity cannot enable demo services or submit without a configured reviewed quote; owned persistent history returns a genuine empty list');
  await logout();

  for (const [email, heading, paths] of [
    [staffEmail, 'Restaurant management unavailable', ['/', '/edit-menu', '/orders', '/profile']],
    [adminEmail, 'Student verification', ['/admin']],
  ]) {
    await page.goto(origin + '/login'); await login(email);
    await visible(page.getByRole('heading', { name: email === staffEmail ? 'Your Menu' : heading, exact: true }));
    for (const width of [360, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of paths) {
        await page.goto(origin + path); await visible(page.getByRole('heading', { name: path === '/profile' ? 'Profile' : path === '/' ? 'Your Menu' : path === '/edit-menu' ? 'Edit Your Menu' : path === '/orders' ? 'Orders' : heading, exact: true }));
        await overflow(`${email.startsWith('synthetic.staff') ? 'staff' : 'admin'}-${width}-${path}`);
      }
      if (width === 360 || width === 1440) await screenshot(`${email.startsWith('synthetic.staff') ? 'staff' : 'admin'}-${width}`);
    }
    await page.goto(origin + '/account');
    await visible(page.getByRole('heading', { name: 'Access denied' }));
    await logout();
  }
  report.checks.push('provisioned staff/admin navigation and direct routes, zero legacy requests');
  await page.addInitScript(() => { window.BroadcastChannel = class { constructor() { throw new Error('Synthetic restricted storage'); } }; });
  await page.goto(origin + '/login');
  await visible(page.getByRole('link', { name: 'Student signup', exact: true }));
  assert.equal(await page.getByRole('button', { name: 'Log in', exact: true }).isEnabled(), true);
  report.checks.push('restricted BroadcastChannel does not crash identity loading');
  await page.goto(origin + '/tests/fixtures/roles.html');
  await page.getByLabel('Test identity', { exact: true }).selectOption('staff');
  const openFixture = async (path) => {
    await page.getByLabel('Direct test URL', { exact: true }).fill(path);
    await page.getByRole('button', { name: 'Open test URL', exact: true }).click();
  };
  await openFixture('/');
  const addFood = page.getByRole('button', { name: 'Add food', exact: true });
  await visible(addFood); await addFood.click();
  const dialog = page.getByRole('dialog', { name: 'Add food', exact: true });
  await visible(dialog);
  assert.ok(await dialog.evaluate((element) => element.contains(document.activeElement)));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await dialog.evaluate((element) => element.contains(document.activeElement)));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await addFood.evaluate((element) => element === document.activeElement));
  await page.getByLabel('Test identity', { exact: true }).selectOption('verified');
  await openFixture('/browse?campus=aau-4k');
  await page.getByRole('link', { name: /View sample menu/ }).first().click();
  await page.getByRole('button', { name: /Add to cart:/ }).first().click();
  await openFixture('/checkout');
  const recipient = page.getByLabel('Recipient name (required)', { exact: true });
  await visible(recipient); await recipient.fill('Synthetic private draft A');
  await page.getByLabel('Test identity', { exact: true }).selectOption('other-student');
  await page.waitForFunction(() => document.querySelector('input[name="recipientName"]')?.value === '');
  await page.getByLabel('Test identity', { exact: true }).selectOption('verified');
  await page.waitForFunction(() => document.querySelector('input[name="recipientName"]')?.value === '');
  assert.equal(await page.getByText('Synthetic private draft A', { exact: true }).count(), 0);
  report.checks.push('isolated merchant dialog focus trap/Escape/restoration and checkout draft cleanup across identities');
  assert.equal(report.externalRequests.length, 0);
  assert.equal(report.pageErrors.length, 0);
  assert.equal(logs.some((message) => message.includes(password) || message.includes('postgresql://')), false);
  const storage = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
  assert.equal(/password|csrf|sessionid|@example\.test/i.test(JSON.stringify(storage)), false);
  report.checks.push('no credentials/evidence/identity in browser storage; no external requests/page crashes');
  report.success = true;
} catch (error) {
  report.success = false;
  report.error = String(error.message).replaceAll(password, '[redacted]');
  if (activePage) {
    report.failurePath = new URL(activePage.url()).pathname;
    report.failureText = (await activePage.locator('body').innerText()).replaceAll(password, '[redacted]');
    await activePage.screenshot({ path: join(output, 'failure.png'), fullPage: true });
  }
  console.error(report.error); process.exitCode = 1;
} finally {
  await browser?.close(); await vite?.close(); await closeApi();
  db?.release(); await pool?.end();
  if (cluster) await cluster.cleanup();
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(`Full-stack browser report: ${join(output, 'report.json')}`);
}
