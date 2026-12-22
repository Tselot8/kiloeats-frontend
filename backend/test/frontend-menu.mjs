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

// MENU_BROWSER_FIXTURE: operational fixture/provisioning is outside app imports.
const output = process.env.KILOEATS_BROWSER_OUTPUT || await mkdtemp(join(tmpdir(), 'kiloeats-menu-browser-'));
const password = 'Synthetic profile browser password 2026';
const a = '17000000-0000-4000-8000-000000000101', b = '17000000-0000-4000-8000-000000000102';
const fields = { name: 'Shiro', description: 'Synthetic chickpea stew served with injera', price: '180.29', image: '', isAvailable: true };
const report = { checks: [], screenshots: [], externalRequests: [], pageErrors: [], viewportChecks: [], menuReads: 0, menuWrites: 0 };
let cluster, pool, db, api, vite, browser, page;
try {
  if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH to an existing local playwright/index.mjs.');
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
  const { createServer } = await import(new URL('../../node_modules/vite/dist/node/index.js', import.meta.url));
  cluster = await createDisposablePostgres();
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: cluster.databases.test });
  pool = createPool(config); db = await pool.connect(); await migrate(db, config);
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Restaurant A','approved'),($2,'Synthetic Restaurant B','approved')", [a, b]);
  const multi = await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Multi Staff', email: 'menu.multi@example.test', password, restaurantId: a });
  await provisionAccount(db, config, { action: 'assign-staff', userId: multi.userId, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic B Staff', email: 'menu.b@example.test', password, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Unassigned', email: 'menu.none@example.test', password });
  await provisionAccount(db, config, { action: 'create-admin', name: 'Synthetic Admin', email: 'menu.admin@example.test', password });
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
  page.on('request', (request) => { if (new URL(request.url()).pathname.includes('/menu-')) { if (['POST', 'PATCH'].includes(request.method())) report.menuWrites++; else if (request.method() === 'GET') report.menuReads++; } });
  const visible = async (locator) => locator.first().waitFor({ state: 'visible', timeout: 15000 });
  const screenshot = async (name) => { await page.screenshot({ path: join(output, `${name}.png`), fullPage: true }); report.screenshots.push(`${name}.png`); };
  const overflow = async (name) => {
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, name);
    assert.equal(await page.getByRole('dialog').evaluateAll((elements) => elements.some((element) => element.scrollWidth > element.clientWidth + 1)), false, `Dialog overflow: ${name}`);
    report.viewportChecks.push(name);
  };
  const login = async (email) => {
    await page.goto(origin + '/login?returnTo=%2F');
    await page.getByLabel('Email', { exact: true }).fill(email); await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Log in', exact: true }).click();
    await page.waitForURL(origin + '/'); await visible(page.getByRole('heading', { name: 'Your Menu', exact: true }));
  };
  const add = async () => { await page.getByRole('button', { name: 'Add food', exact: true }).click(); await visible(page.getByRole('dialog', { name: 'Add food', exact: true })); };
  const input = (name) => page.getByLabel(name, { exact: true });
  const fill = async (value) => {
    for (const [label, key] of [['Food name (required)','name'],['Description (required)','description'],['Price in birr (required)','price'],['Image URL (optional)','image']]) await input(label).fill(value[key]);
    await input('Availability').selectOption(String(value.isAvailable));
  };
  const closed = async () => { await page.getByRole('dialog').waitFor({ state: 'hidden' }); };
  const csrf = async () => (await (await context.request.get(origin + '/auth/csrf')).json()).csrfToken;
  const menuPath = `/api/restaurants/${a}/menu-items`;
  await page.goto(origin + '/'); await visible(page.getByRole('heading', { name: 'Log in required' })); assert.equal(report.menuReads,0);
  await login('menu.multi@example.test'); await visible(page.getByRole('heading', { name: 'Select a restaurant' })); assert.equal(report.menuReads,0);
  await input('Restaurant').selectOption(a); await visible(page.getByRole('heading', { name: 'Your menu is empty' }));
  report.checks.push('guest denied; explicit multiple-membership selection; genuine empty backend menu');

  for (const width of [360,390,768,1440]) {
    await page.setViewportSize({ width,height:900 }); await add();
    const dialog=page.getByRole('dialog'); assert.ok(await input('Food name (required)').evaluate(el=>el===document.activeElement));
    await page.keyboard.press('Shift+Tab'); assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));
    assert.ok(await page.evaluate(()=>{const style=getComputedStyle(document.activeElement);return style.outlineStyle!=='none'||style.boxShadow!=='none';}));
    const before=report.menuWrites; await dialog.getByRole('button',{name:'Add food',exact:true}).click();
    assert.equal(await input('Food name (required)').getAttribute('aria-invalid'),'true'); assert.equal(report.menuWrites,before);
    const value={...fields,name:`Synthetic Shiro ${width}`,isAvailable:width!==390,image:width===768?`${origin}/demo/bowl.svg`:width===390?`${origin}/missing-synthetic-food.jpg`:'',...(width===360?{description:'Synthetic long description '+ 'InjeraWithShiro'.repeat(60)}:{})};
    await fill(value); await overflow(`create-${width}`); if([360,1440].includes(width))await screenshot(`menu-add-${width}`);
    await dialog.getByRole('button',{name:'Add food',exact:true}).evaluate(button=>{button.click();button.click();});
    await closed();await visible(page.getByRole('heading',{name:value.name,exact:true})); assert.equal(report.menuWrites,before+1);
    await page.waitForFunction(()=>document.activeElement?.id==='menu-add');
    if(width===768)assert.equal(await page.getByRole('img',{name:value.name,exact:true}).evaluate(el=>el.complete&&el.naturalWidth>0),true);
    else await visible(page.getByRole('img',{name:`No image available for ${value.name}`,exact:true}));
    await overflow(`menu-${width}`);if([360,1440].includes(width))await screenshot(`menu-${width}`);
    report.checks.push(`real create, validation, duplicate guard, availability, image fallback and focus ${width}px`);
  }
  await page.reload(); await visible(page.getByRole('heading',{name:'Select a restaurant'})); await input('Restaurant').selectOption(a);await visible(page.getByRole('heading',{name:'Synthetic Shiro 1440',exact:true}));
  report.checks.push('database items survive refresh, multiple-membership selection remains explicit');
  await page.getByRole('link',{name:'Edit Menu',exact:true}).click();await visible(page.getByRole('heading',{name:'Edit Your Menu',exact:true}));
  const items=(await (await context.request.get(origin+menuPath)).json()).items, first=items.find(item=>item.name==='Synthetic Shiro 1440');
  await input('Food item').selectOption(first.id);await visible(page.getByRole('dialog',{name:'Edit food',exact:true}));
  await input('Food name (required)').fill('Synthetic retained menu draft');
  const checked=page.waitForResponse(response=>new URL(response.url()).pathname==='/auth/me'&&response.status()===200);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await checked;await visible(input('Food name (required)'));assert.equal(await input('Food name (required)').inputValue(),'Synthetic retained menu draft');
  await page.keyboard.press('Escape');await closed();await page.waitForFunction(()=>document.activeElement?.id==='live-food-selection');
  report.checks.push('edit route uses stable ID; same-actor auth check retains draft; Escape restores focus');

  await page.getByRole('button',{name:'Edit selected food',exact:true}).click();await input('Food name (required)').fill('Synthetic failed edit input');
  await page.route('**/api/restaurants/*/menu-items/*',route=>route.request().method()==='PATCH'?route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{code:'INVALID_MENU_ITEM'}})}):route.continue());
  await page.getByRole('button',{name:'Save changes',exact:true}).click();await visible(page.getByRole('alert').filter({hasText:'rejected'}));
  assert.equal(await input('Food name (required)').inputValue(),'Synthetic failed edit input');await page.unroute('**/api/restaurants/*/menu-items/*');
  await page.getByRole('button',{name:'Save changes',exact:true}).click();await closed();await visible(page.getByRole('heading',{name:'Synthetic failed edit input',exact:true}));
  report.checks.push('intercepted confirmed failure retains input; one explicit subsequent save succeeds');

  await page.getByRole('button',{name:'Edit selected food',exact:true}).click();await input('Food name (required)').fill('Synthetic conflict draft');
  const current=(await (await context.request.get(origin+`${menuPath}/${first.id}`)).json()).item;
  const competing=await context.request.patch(origin+`${menuPath}/${first.id}`,{headers:{Origin:origin,'X-CSRF-Token':await csrf()},data:{version:current.version,name:'Synthetic other writer',description:current.description,priceMinor:current.priceMinor,image:current.image,isAvailable:current.isAvailable}});assert.equal(competing.status(),200);
  await page.getByRole('button',{name:'Save changes',exact:true}).click();await visible(page.getByRole('heading',{name:'Review the current item',exact:true}));
  assert.equal(await input('Food name (required)').inputValue(),'Synthetic conflict draft');assert.equal(await page.getByRole('button',{name:'Save changes',exact:true}).isDisabled(),true);
  await page.getByRole('button',{name:'Load current item for review',exact:true}).click();await visible(page.getByText('Synthetic other writer',{exact:true}));
  await overflow('conflict-1440');await screenshot('menu-conflict-1440');
  await page.getByRole('button',{name:'Keep draft and use reviewed version',exact:true}).click();await page.getByRole('button',{name:'Save changes',exact:true}).click();await closed();
  report.checks.push('real concurrent writer produces 409, preserves draft and requires deliberate reviewed version before new write');

  await page.getByRole('link',{name:'Back to Menu',exact:true}).click();await visible(page.getByRole('heading',{name:'Your Menu',exact:true}));
  await add();await fill({...fields,name:'Synthetic uncertain creation'});let committed=false;
  await page.route('**/api/restaurants/*/menu-items',async route=>{
    if(route.request().method()!=='POST')return route.continue();const response=await route.fetch();assert.equal(response.status(),201);committed=true;await route.abort('failed');
  });
  const beforeUncertain=report.menuWrites;await page.getByRole('dialog').getByRole('button',{name:'Add food',exact:true}).click();await visible(page.getByRole('heading',{name:'Check the creation result',exact:true}));assert.equal(committed,true);
  assert.equal(report.menuWrites,beforeUncertain+1);assert.equal(await input('Food name (required)').isDisabled(),true);
  await page.keyboard.press('Escape');await closed();await visible(page.getByRole('heading',{name:'Unresolved creation',exact:true}));
  await page.waitForFunction(()=>document.activeElement?.id==='menu-resume');await page.getByRole('button',{name:'Resume creation check',exact:true}).click();
  assert.equal(await page.getByRole('dialog').getByRole('button',{name:'Add food',exact:true}).isDisabled(),true);
  await page.unroute('**/api/restaurants/*/menu-items');
  await page.setViewportSize({width:360,height:900});await page.getByRole('button',{name:'Check creation result',exact:true}).click();await visible(page.getByRole('button',{name:'Use confirmed creation result',exact:true}));
  await overflow('uncertain-create-360');await screenshot('menu-reconcile-360');assert.equal(report.menuWrites,beforeUncertain+1);
  await page.getByRole('button',{name:'Use confirmed creation result',exact:true}).click();await closed();await visible(page.getByRole('heading',{name:'Synthetic uncertain creation',exact:true}));
  assert.equal((await (await context.request.get(origin+menuPath)).json()).items.filter(item=>item.name==='Synthetic uncertain creation').length,1);
  report.checks.push('real committed creation/lost response: immutable operation key, no retry, one row, read-only reconciliation');

  await page.getByRole('button',{name:'Archive Synthetic uncertain creation',exact:true}).click();await visible(page.getByRole('dialog',{name:'Archive food?',exact:true}));
  assert.ok(await page.getByRole('button',{name:'Keep item',exact:true}).evaluate(el=>el===document.activeElement));
  await page.keyboard.press('Escape');await closed();assert.equal(await page.getByRole('heading',{name:'Synthetic uncertain creation',exact:true}).count(),1);
  await page.getByRole('button',{name:'Archive Synthetic uncertain creation',exact:true}).click();const beforeArchive=report.menuWrites;
  await page.getByRole('button',{name:'Archive item',exact:true}).evaluate(button=>{button.click();button.click();});await closed();assert.equal(report.menuWrites,beforeArchive+1);
  assert.equal(await page.getByRole('heading',{name:'Synthetic uncertain creation',exact:true}).count(),0);await page.waitForFunction(()=>document.activeElement?.id==='menu-add');
  report.checks.push('accessible archival confirmation, cancel, duplicate prevention and confirmed removal from active menu');

  await page.route('**/api/restaurants/*/menu-items',route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}));
  await page.getByRole('button',{name:'Refresh menu',exact:true}).click();await visible(page.getByText('Showing the last confirmed menu.',{exact:true}));assert.ok(await page.getByRole('heading',{name:'Synthetic Shiro 360',exact:true}).isVisible());
  await page.unroute('**/api/restaurants/*/menu-items');await page.getByRole('button',{name:'Retry loading menu',exact:true}).click();await visible(page.getByRole('button',{name:'Edit Synthetic Shiro 360',exact:true}));
  report.checks.push('intercepted list outage preserves existing data, explicit retry restores ready state');

  await page.getByRole('button',{name:'Edit Synthetic Shiro 360',exact:true}).click();await input('Food name (required)').fill('Synthetic old actor private draft');let release;
  await page.route('**/api/restaurants/*/menu-items/*',async route=>{
    if(route.request().method()!=='PATCH')return route.continue();const response=await route.fetch();assert.equal(response.status(),200);await new Promise(resolve=>{release=resolve;});try{await route.fulfill({response});}catch{/* Old actor request can be aborted. */}
  });
  await page.getByRole('button',{name:'Save changes',exact:true}).click();const deadline=Date.now()+5000;while(!release&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(typeof release,'function');
  await db.query("UPDATE users SET account_status='disabled' WHERE id=$1",[multi.userId]);await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await visible(page.getByRole('heading',{name:'Log in required',exact:true}));release();await page.unroute('**/api/restaurants/*/menu-items/*');
  await login('menu.b@example.test');await visible(page.getByRole('heading',{name:'Your menu is empty',exact:true}));assert.equal(await page.getByText('Synthetic old actor private draft',{exact:true}).count(),0);
  await page.goto(origin+'/orders');await visible(page.getByRole('heading',{name:'Orders',exact:true}));await visible(page.getByRole('heading',{name:'No orders on this page',exact:true}));
  report.checks.push('identity revocation during delayed save clears prior data and ignores late responses; other restaurant remains empty; the remaining assigned restaurant has an empty backend order list');
  await page.getByRole('button',{name:'Log out',exact:true}).click();await visible(page.getByRole('link',{name:'Student signup',exact:true}));await login('menu.none@example.test');await visible(page.getByRole('heading',{name:'No approved restaurant membership',exact:true}));
  const noMembershipReads=report.menuReads;await page.getByRole('button',{name:'Refresh restaurant access',exact:true}).click();await visible(page.getByRole('heading',{name:'No approved restaurant membership',exact:true}));assert.equal(report.menuReads,noMembershipReads);
  report.checks.push('unassigned staff make zero menu requests');
  assert.equal(report.externalRequests.length,0);assert.equal(report.pageErrors.length,0);report.success=true;
} catch(error) {
  report.success=false;report.error=String(error.message).replaceAll(password,'[redacted]');report.failureStack=String(error.stack).replaceAll(password,'[redacted]');console.error(report.error);process.exitCode=1;
  if(page){report.failurePath=new URL(page.url()).pathname;report.failureText=(await page.locator('body').innerText()).replaceAll(password,'[redacted]');await page.screenshot({path:join(output,'menu-failure.png'),fullPage:true});}
} finally {
  await browser?.close();await vite?.close();if(api)await new Promise(resolve=>api.close(resolve));db?.release();await pool?.end();if(cluster)await cluster.cleanup();
  await writeFile(join(output,'menu-report.json'),JSON.stringify(report,null,2));console.log(`Menu browser report: ${join(output,'menu-report.json')}`);
}
