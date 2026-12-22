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
import { createApp } from '../src/app.js';
import { createProfileRouter } from '../src/restaurants/profile.js';
import { createMenuRouter } from '../src/restaurants/menu.js';
import { createPublicCatalogRouter } from '../src/public/catalog.js';
import { createAdminRestaurantRouter } from '../src/admin/restaurants.js';
import { provisionAccount } from '../src/auth/provision.js';

// PROFILE_BROWSER_FIXTURE: operational fixture/provisioning is outside app imports.
const output = process.env.KILOEATS_BROWSER_OUTPUT || await mkdtemp(join(tmpdir(), 'kiloeats-profile-browser-'));
const password = 'Synthetic profile browser password 2026';
const a = '17000000-0000-4000-8000-000000000101', b = '17000000-0000-4000-8000-000000000102';
const fields = { name: 'Synthetic Profile Kitchen', email: 'kitchen@example.test', location: 'Synthetic campus entrance', openingHours: 'Mon–Fri 09:00–17:00', cuisineType: 'Ethiopian' };
const report = { checks: [], screenshots: [], externalRequests: [], pageErrors: [], viewportChecks: [], profileReads: 0, profileWrites: 0 };
let cluster, pool, db, api, vite, browser, page;
try {
  if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH to an existing local playwright/index.mjs.');
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
  const { createServer } = await import(new URL('../../node_modules/vite/dist/node/index.js', import.meta.url));
  cluster = await createDisposablePostgres();
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: cluster.databases.test });
  pool = createPool(config); db = await pool.connect(); await migrate(db, config);
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Restaurant A','approved'),($2,'Synthetic Restaurant B','approved')", [a, b]);
  const multi = await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Multi Staff', email: 'profile.multi@example.test', password, restaurantId: a });
  await provisionAccount(db, config, { action: 'assign-staff', userId: multi.userId, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic B Staff', email: 'profile.b@example.test', password, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Unassigned', email: 'profile.none@example.test', password });
  await provisionAccount(db, config, { action: 'create-admin', name: 'Synthetic Admin', email: 'profile.admin@example.test', password });
  const frontPort = await freePort(), apiPort = await freePort(), origin = `http://127.0.0.1:${frontPort}`;
  const authConfig = loadAuthConfig({ TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' }, 'test');
  const auth = createAuth({ pool, config: authConfig });
  api = createApp({restaurantOrders:createRestaurantOrderRouter({pool,auth,config:authConfig}), delivery:createDeliveryRouter({pool,auth,config:authConfig}), verification:createVerificationRouter({pool,auth,config:authConfig}), auth, profiles: createProfileRouter({ pool, auth, config: authConfig }), menus: createMenuRouter({ pool, auth, config: authConfig }), catalog: createPublicCatalogRouter({ pool, config: authConfig }), adminRestaurants: createAdminRestaurantRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true }).listen(apiPort, '127.0.0.1');
  await once(api, 'listening');
  vite = await createServer({ root: fileURLToPath(new URL('../../', import.meta.url)), logLevel: 'silent', server: { host: '127.0.0.1', port: frontPort, strictPort: true,
    proxy: { '^/auth(?:/|$)': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false }, '^/api(?:/|$)': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: false } } } });
  await vite.listen(); browser = await chromium.launch({ channel: 'msedge', headless: true });
  const context = await browser.newContext();
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) { report.externalRequests.push({ origin: url.origin, path: url.pathname }); await route.abort(); }
    else await route.continue();
  });
  page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) { if (request.method() === 'PATCH') report.profileWrites++; else if (request.method() === 'GET') report.profileReads++; } });
  const visible = async (locator) => locator.first().waitFor({ state: 'visible', timeout: 15000 });
  const screenshot = async (name) => { await page.screenshot({ path: join(output, `${name}.png`), fullPage: true }); report.screenshots.push(`${name}.png`); };
  const overflow = async (name) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
    assert.equal(await page.getByRole('dialog').evaluateAll((elements) => elements.some((element) => element.scrollWidth > element.clientWidth + 1)), false, `Dialog overflow: ${name}`);
    report.viewportChecks.push(name);
  };
  const login = async (email) => {
    await page.goto(origin + '/login?returnTo=%2Fprofile');
    await page.getByLabel('Email', { exact: true }).fill(email); await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL(/\/profile$/); await visible(page.getByRole('heading', { name: 'Profile', exact: true }));
  };
  const edit = async () => { await page.getByRole('button', { name: 'Edit profile', exact: true }).click(); await visible(page.getByRole('dialog', { name: 'Edit restaurant profile' })); };
  const nameInput = () => page.getByLabel('Restaurant name (required)', { exact: true });
  const fill = async (value) => {
    for (const [label, key] of [['Restaurant name', 'name'], ['Email', 'email'], ['Location', 'location'], ['Opening hours', 'openingHours'], ['Cuisine type', 'cuisineType']]) await page.getByLabel(`${label} (required)`, { exact: true }).fill(value[key]);
  };
  const saved = async (name) => { await page.getByRole('dialog').waitFor({ state: 'hidden' }); await visible(page.getByRole('heading', { name, exact: true })); };
  const apiPath = `/api/restaurants/${a}/profile`;
  await page.goto(origin + '/profile'); await visible(page.getByRole('heading', { name: 'Log in required' })); assert.equal(report.profileReads, 0);
  await login('profile.multi@example.test');
  await visible(page.getByRole('heading', { name: 'Select a restaurant' })); assert.equal(report.profileReads, 0);
  await page.getByLabel('Restaurant', { exact: true }).selectOption(a);
  await visible(page.getByRole('heading', { name: 'Synthetic Restaurant A', exact: true }));
  assert.equal(await page.getByText('Not provided', { exact: true }).count(), 4);
  report.checks.push('guest denied; multiple memberships require explicit selection; genuine missing fields shown without invention');

  for (const width of [360, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 }); await edit();
    const dialog = page.getByRole('dialog'); assert.ok(await dialog.evaluate((element) => element.contains(document.activeElement)));
    await page.keyboard.press('Shift+Tab'); assert.ok(await dialog.evaluate((element) => element.contains(document.activeElement)));
    assert.ok(await page.evaluate(() => { const style = getComputedStyle(document.activeElement); return style.outlineStyle !== 'none' || style.boxShadow !== 'none'; }));
    await nameInput().fill(''); const before = report.profileWrites;
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    assert.equal(await nameInput().getAttribute('aria-invalid'), 'true'); assert.ok(await nameInput().evaluate((element) => element === document.activeElement));
    assert.equal(report.profileWrites, before);
    const value = { ...fields, name: `Synthetic Kitchen ${width}`, ...(width === 360 ? { location: 'Synthetic long text ' + 'CampusGate'.repeat(25) } : {}) }; await fill(value);
    await overflow(`edit-${width}`); if ([360, 1440].includes(width)) await screenshot(`profile-edit-${width}`);
    await page.getByRole('button', { name: 'Save changes', exact: true }).evaluate((button) => { button.click(); button.click(); });
    await saved(value.name); assert.equal(report.profileWrites, before + 1);
    await page.waitForFunction(() => document.activeElement?.id === 'profile-edit');
    await overflow(`profile-${width}`); if ([360, 1440].includes(width)) await screenshot(`profile-${width}`);
    report.checks.push(`real save/validation/duplicate protection/dialog focus ${width}px`);
  }
  await page.reload(); await visible(page.getByRole('heading', { name: 'Select a restaurant' }));
  await page.getByLabel('Restaurant', { exact: true }).selectOption(a); await visible(page.getByRole('heading', { name: 'Synthetic Kitchen 1440', exact: true }));
  report.checks.push('database save survives page refresh; multiple-membership selection is explicit again');

  await edit(); await nameInput().fill('Synthetic retained draft');
  const checked = page.waitForResponse((response) => new URL(response.url()).pathname === '/auth/me' && response.status() === 200);
  await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await checked;
  await visible(nameInput()); assert.equal(await nameInput().inputValue(), 'Synthetic retained draft');
  await page.keyboard.press('Escape'); await page.getByRole('dialog').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement?.id === 'profile-edit');
  report.checks.push('background identity check retains a same-actor draft; Escape cancels and restores focus');

  await edit(); await nameInput().fill('Synthetic failed-save draft');
  await page.route('**/api/restaurants/*/profile', (route) => route.request().method() === 'PATCH'
    ? route.fulfill({ status: 400, json: { error: { code: 'INVALID_PROFILE', message: 'Synthetic rejection' } } }) : route.continue());
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await visible(page.getByRole('alert').filter({ hasText: 'The profile was rejected.' }));
  assert.equal(await nameInput().inputValue(), 'Synthetic failed-save draft');
  await page.unroute('**/api/restaurants/*/profile'); await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await saved('Synthetic failed-save draft'); report.checks.push('intercepted confirmed rejection retains input; explicit retry saves once');

  await edit(); await nameInput().fill('Synthetic conflict draft');
  const current = await page.evaluate(async (path) => (await (await fetch(path)).json()).profile, apiPath);
  const proof = await context.request.get(origin + '/auth/csrf');
  const competing = await context.request.patch(origin + apiPath, { headers: { Origin: origin, 'X-CSRF-Token': (await proof.json()).csrfToken }, data: { version: current.version, ...fields, name: 'Synthetic competing editor' } });
  assert.equal(competing.status(), 200);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await visible(page.getByRole('alert').filter({ hasText: 'This profile changed' }));
  assert.equal(await nameInput().inputValue(), 'Synthetic conflict draft'); assert.equal(await page.getByRole('button', { name: 'Save changes', exact: true }).isDisabled(), true);
  await page.getByRole('button', { name: 'Load current profile for review', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Keep draft and use reviewed version', exact: true }));
  assert.equal(await nameInput().inputValue(), 'Synthetic conflict draft');
  await overflow('conflict-1440'); await screenshot('profile-conflict-1440');
  const beforeRebase = report.profileWrites;
  await page.getByRole('button', { name: 'Keep draft and use reviewed version', exact: true }).click(); assert.equal(report.profileWrites, beforeRebase);
  await page.getByRole('button', { name: 'Save changes', exact: true }).click(); await saved('Synthetic conflict draft');
  report.checks.push('real concurrent backend edit yields 409, retained draft, deliberate read/review/rebase and explicit new write');

  await edit(); await nameInput().fill('Synthetic uncertain committed value');
  let uncertainWrites = 0;
  await page.route('**/api/restaurants/*/profile', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    uncertainWrites++; const response = await route.fetch(); assert.equal(response.status(), 200); await route.abort('failed');
  });
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  await visible(page.getByRole('alert').filter({ hasText: 'The save outcome is uncertain.' }));
  assert.equal(await nameInput().inputValue(), 'Synthetic uncertain committed value'); assert.equal(uncertainWrites, 1);
  await page.unroute('**/api/restaurants/*/profile');
  await page.getByRole('button', { name: 'Load current profile for review', exact: true }).click();
  await visible(page.getByRole('button', { name: 'Discard draft and use current profile', exact: true }));
  await page.setViewportSize({ width: 360, height: 900 }); await overflow('uncertain-review-360'); await screenshot('profile-review-360');
  await page.getByRole('button', { name: 'Discard draft and use current profile', exact: true }).click(); await saved('Synthetic uncertain committed value');
  report.checks.push('real committed save with intercepted lost response reconciles read-only; no repeated write or false save claim');

  for (const status of [503, 404]) {
    await page.route('**/api/restaurants/*/profile', (route) => route.fulfill({ status, json: { error: { code: status === 404 ? 'NOT_FOUND' : 'UNAVAILABLE' } } }));
    await page.getByRole('button', { name: 'Refresh profile', exact: true }).click();
    await visible(page.getByText('Showing the last loaded profile.', { exact: true }));
    assert.ok(await page.getByRole('heading', { name: 'Synthetic uncertain committed value', exact: true }).isVisible());
    await page.unroute('**/api/restaurants/*/profile'); await page.getByRole('button', { name: 'Retry loading profile', exact: true }).click();
    await page.getByRole('button', { name: 'Edit profile', exact: true }).waitFor({ state: 'visible' });
  }
  report.checks.push('intercepted unavailable/missing reads preserve last data and recover with read-only retry');

  await edit(); await nameInput().fill('Synthetic private old actor value');
  let release;
  await page.route('**/api/restaurants/*/profile', async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const response = await route.fetch(); assert.equal(response.status(), 200);
    await new Promise((resolve) => { release = resolve; });
    try { await route.fulfill({ response }); } catch { /* The old actor's request may already be aborted. */ }
  });
  await page.getByRole('button', { name: 'Save changes', exact: true }).click();
  const deadline = Date.now() + 5000; while (!release && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(typeof release, 'function');
  await db.query("UPDATE users SET account_status = 'disabled' WHERE id = $1", [multi.userId]);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await visible(page.getByRole('heading', { name: 'Log in required', exact: true }));
  release(); await page.unroute('**/api/restaurants/*/profile');
  assert.equal(await page.getByRole('dialog').count(), 0);
  await login('profile.b@example.test'); await visible(page.getByRole('heading', { name: 'Synthetic Restaurant B', exact: true }));
  assert.equal(await page.getByText('Synthetic private old actor value', { exact: true }).count(), 0);
  const denial = await page.evaluate(async (path) => (await fetch(path)).status, apiPath); assert.equal(denial, 403);
  report.checks.push('identity revocation during a delayed save clears old UI/draft; another actor sees only their own restaurant; cross-read denied');

  await page.getByRole('button', { name: 'Log out', exact: true }).click(); await visible(page.getByRole('link', { name: 'Student signup', exact: true }));
  const readsBefore = report.profileReads; await login('profile.none@example.test'); await visible(page.getByRole('heading', { name: 'No approved restaurant membership', exact: true }));
  await page.getByRole('button', { name: 'Refresh restaurant access', exact: true }).click();
  await visible(page.getByRole('heading', { name: 'No approved restaurant membership', exact: true }));
  assert.equal(report.profileReads, readsBefore);
  report.checks.push('unassigned staff have a clear empty state and make zero profile requests');
  const unassignedOrderRequests=[];page.on('request',request=>{if(/\/api\/restaurants\/[^/]+\/orders/.test(new URL(request.url()).pathname))unassignedOrderRequests.push(request.url());});
  await page.goto(origin+'/orders');await visible(page.getByRole('heading',{name:'Orders',exact:true}));await visible(page.getByRole('heading',{name:'No approved restaurant membership',exact:true}));assert.equal(unassignedOrderRequests.length,0);
  report.checks.push('unassigned staff see no approved membership and issue zero backend order requests');
  assert.equal(report.externalRequests.length, 0); assert.equal(report.pageErrors.length, 0);
  report.success = true;
} catch (error) {
  report.success = false; report.error = String(error.message).replaceAll(password, '[redacted]'); report.failureStack = String(error.stack).replaceAll(password, '[redacted]'); console.error(report.error); process.exitCode = 1;
  if (page) { report.failurePath = new URL(page.url()).pathname; report.failureFocus = await page.evaluate(() => ({ tag: document.activeElement?.tagName, id: document.activeElement?.id })); report.failureText = (await page.locator('body').innerText()).replaceAll(password, '[redacted]'); await page.screenshot({ path: join(output, 'profile-failure.png'), fullPage: true }); }
} finally {
  await browser?.close(); await vite?.close(); if (api) await new Promise((resolve) => api.close(resolve));
  db?.release(); await pool?.end(); if (cluster) await cluster.cleanup();
  await writeFile(join(output, 'profile-report.json'), JSON.stringify(report, null, 2)); console.log(`Profile browser report: ${join(output, 'profile-report.json')}`);
}
