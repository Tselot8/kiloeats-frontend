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

// PUBLIC_CATALOG_BROWSER_FIXTURE: synthetic data/controls never imported by app.
const output = process.env.KILOEATS_BROWSER_OUTPUT || await mkdtemp(join(tmpdir(), 'kiloeats-browsing-browser-'));
const password = 'Synthetic public catalog browser password 2026';
const a = '19000000-0000-4000-8000-000000000101', b = '19000000-0000-4000-8000-000000000102', hidden = '19000000-0000-4000-8000-000000000103';
const report = { checks: [], screenshots: [], externalRequests: [], pageErrors: [], viewportChecks: [], publicReads: 0, publicWrites: 0 };
let cluster, pool, db, api, vite, browser, page;
try {
  if (!process.env.PLAYWRIGHT_MODULE_PATH) throw new Error('Set PLAYWRIGHT_MODULE_PATH to an existing local playwright/index.mjs.');
  const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href);
  const { createServer } = await import(new URL('../../node_modules/vite/dist/node/index.js', import.meta.url));
  cluster = await createDisposablePostgres();
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: cluster.databases.test }); pool = createPool(config); db = await pool.connect(); await migrate(db, config);
  const frontPort = await freePort(), apiPort = await freePort(), origin = `http://127.0.0.1:${frontPort}`;
  await db.query("INSERT INTO restaurants(id,name,approval_status,location,cuisine_type,opening_hours) VALUES ($1,'Synthetic Campus Kitchen','approved','Synthetic campus gate','Ethiopian','Hours by arrangement'),($2,'Synthetic 6K Kitchen','approved',NULL,NULL,NULL),($3,'Hidden Pending Kitchen','pending',NULL,NULL,NULL)", [a,b,hidden]);
  await db.query("INSERT INTO restaurant_campuses VALUES ($1,'aau-4k'),($1,'aau-5k'),($2,'aau-6k'),($3,'aau-4k')", [a,b,hidden]);
  const items = (await db.query(`INSERT INTO restaurant_menu_items(restaurant_id,name,description,price_minor,is_available,image_url,archived_at)
    VALUES ($1,'Synthetic Shiro','Chickpea stew served with injera',18029,true,$2,NULL),($1,'Synthetic Tibs','Sauteed meat',25000,false,$3,NULL),($1,'Archived Firfir','Injera dish',10000,false,'',now()) RETURNING id,name`, [a,`${origin}/src/images/ethiopian/shiro-photo.jpg`,`${origin}/missing-synthetic-dish.jpg`])).rows;
  const shiro = items.find(item => item.name === 'Synthetic Shiro').id;
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic Catalog Staff', email: 'catalog.browser.staff@example.test', password, restaurantId: a });
  const authConfig = loadAuthConfig({ TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' }, 'test'), auth = createAuth({ pool, config: authConfig });
  api = createApp({restaurantOrders:createRestaurantOrderRouter({pool,auth,config:authConfig}), delivery:createDeliveryRouter({pool,auth,config:authConfig}), verification:createVerificationRouter({pool,auth,config:authConfig}), auth, profiles: createProfileRouter({ pool, auth, config: authConfig }), menus: createMenuRouter({ pool, auth, config: authConfig }), catalog: createPublicCatalogRouter({ pool, config: authConfig }), adminRestaurants: createAdminRestaurantRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true }).listen(apiPort,'127.0.0.1');await once(api,'listening');
  vite = await createServer({ root:fileURLToPath(new URL('../../',import.meta.url)),logLevel:'silent',server:{host:'127.0.0.1',port:frontPort,strictPort:true,
    proxy:{'^/auth(?:/|$)':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false},'^/api(?:/|$)':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false}}} });await vite.listen();
  browser = await chromium.launch({channel:'msedge',headless:true});
  const newContext = async () => {
    const context = await browser.newContext();
    await context.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (['http:','https:'].includes(url.protocol) && url.origin !== origin) { report.externalRequests.push({origin:url.origin,path:url.pathname});await route.abort(); } else await route.continue();
    });
    context.on('page', next => next.on('pageerror',error=>report.pageErrors.push(error.message)));
    return context;
  };
  const context=await newContext();page=await context.newPage();
  page.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/public/')){if(request.method()==='GET')report.publicReads++;else if(request.method()!=='OPTIONS')report.publicWrites++;}});
  const visible=locator=>locator.first().waitFor({state:'visible',timeout:15000});
  const shot=async name=>{await page.screenshot({path:join(output,`${name}.png`),fullPage:true});report.screenshots.push(`${name}.png`);};
  const overflow=async name=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,name);assert.equal(await page.getByRole('dialog').evaluateAll(elements=>elements.some(el=>el.scrollWidth>el.clientWidth+1)),false,`Dialog ${name}`);report.viewportChecks.push(name);};
  const cartLink=()=>page.getByRole('link',{name:/^Cart \(/});
  const added=()=>visible(page.getByText('No order was placed.',{exact:false}));
  const menuUrl=`/restaurant/${a}?campus=aau-4k`;
  const openCart=async()=>{await cartLink().click();await visible(page.getByRole('heading',{name:'Your cart',exact:true}));await visible(page.getByRole('heading',{name:'Cart checked against the current menu',exact:true}));};
  const backendKey='kiloeats.cart.v2',legacyKey='kiloeats.demoCart.v1';
  for(const width of [360,390,768,1440]){
    await page.setViewportSize({width,height:900});await page.goto(origin+'/browse?campus=aau-4k');await visible(page.getByRole('heading',{name:'Synthetic Campus Kitchen',exact:true}));
    assert.equal(await page.getByRole('heading',{name:'Hidden Pending Kitchen',exact:true}).count(),0);
    await page.waitForFunction(()=>document.querySelector('select[name="campus"]')?.disabled===false);
    assert.equal(await page.getByLabel('Your campus',{exact:true}).locator('option').count(),5);
    await overflow(`browse-${width}`);if([360,1440].includes(width))await shot(`browse-${width}`);
    await page.getByRole('link',{name:'View menu for Synthetic Campus Kitchen',exact:true}).click();await visible(page.getByRole('heading',{name:'Menu for AAU 4K',exact:true}));
    assert.equal(await page.getByRole('button',{name:'Add to cart: Synthetic Tibs',exact:true}).count(),0);assert.equal(await page.getByRole('heading',{name:'Archived Firfir',exact:true}).count(),0);
    await visible(page.getByRole('img',{name:'No image available for Synthetic Tibs',exact:true}));await visible(page.getByRole('img',{name:'Synthetic Shiro',exact:true}));
    assert.equal(await page.getByRole('img',{name:'Synthetic Shiro',exact:true}).evaluate(el=>el.complete&&el.naturalWidth>0),true);
    await overflow(`menu-${width}`);if([360,1440].includes(width))await shot(`student-menu-${width}`);
    await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();await added();await openCart();
    await page.getByLabel('Quantity',{exact:true}).fill('2');await page.getByRole('button',{name:'Update quantity for Synthetic Shiro',exact:true}).click();await visible(page.getByText('360.58 ETB',{exact:true}));
    assert.equal(await page.getByRole('link',{name:'Review delivery quote',exact:true}).getAttribute('href'),'/checkout');assert.equal(await page.getByRole('link',{name:'Review demo checkout',exact:true}).count(),0);
    const stored=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),backendKey);assert.equal(stored.source,'backend');assert.equal(stored.schemaVersion,2);assert.equal(stored.items[0].itemId,shiro);
    await page.reload();await visible(page.getByRole('heading',{name:'Cart checked against the current menu',exact:true}));assert.equal(await page.getByLabel('Quantity',{exact:true}).inputValue(),'2');
    await overflow(`cart-${width}`);if([360,1440].includes(width))await shot(`backend-cart-${width}`);
    await page.getByRole('button',{name:'Clear cart',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Clear your cart?',exact:true});await visible(dialog);
    assert.ok(await page.getByRole('button',{name:'Keep existing cart',exact:true}).evaluate(el=>el===document.activeElement));await page.keyboard.press('Shift+Tab');assert.ok(await dialog.evaluate(el=>el.contains(document.activeElement)));await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
    await page.getByRole('button',{name:'Clear cart',exact:true}).click();await dialog.getByRole('button',{name:'Clear cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Your cart is empty',exact:true}));
    report.checks.push(`browse/menu/add/cart, integer totals, persistence, clear confirmation/focus, imagery/availability ${width}px`);
  }
  for(const [campus,name]of [['aau-5k','Synthetic Campus Kitchen'],['aau-6k','Synthetic 6K Kitchen'],['yared-music-school',null]]){
    await page.goto(origin+`/browse?campus=${campus}`);await visible(page.getByRole('heading',{name:name||'No approved restaurants serving this campus yet',exact:true}));
    if(campus==='aau-6k'){await page.getByRole('link',{name:'View menu for Synthetic 6K Kitchen',exact:true}).click();await visible(page.getByRole('heading',{name:'No food listed yet',exact:true}));}
  }
  await page.goto(origin+menuUrl);await visible(page.getByRole('heading',{name:'Synthetic Campus Kitchen',exact:true}));await page.reload();await visible(page.getByRole('heading',{name:'Synthetic Shiro',exact:true}));
  await page.getByRole('link',{name:'Back to restaurants',exact:true}).click();assert.ok(page.url().endsWith('/browse?campus=aau-4k'));await page.getByLabel('Your campus',{exact:true}).selectOption('aau-5k');await visible(page.getByRole('heading',{name:'Restaurants for AAU 5K',exact:true}));
  await page.goBack();await visible(page.getByRole('heading',{name:'Restaurants for AAU 4K',exact:true}));await page.goForward();await visible(page.getByRole('heading',{name:'Restaurants for AAU 5K',exact:true}));
  report.checks.push('all four campuses, genuine empty restaurant/menu states, direct URLs, refresh and back/forward preserve campus');
  for(const path of [`/restaurant/${a}?campus=aau-6k`,`/restaurant/${hidden}?campus=aau-4k`,'/restaurant/unknown?campus=aau-4k',`/restaurant/${a}`,`/restaurant/${a}?campus=unknown`]){
    await page.goto(origin+path);await visible(page.getByRole('heading',{name:'Restaurant menu',exact:true}));
    await visible(page.getByText(/does not serve|not available for public browsing|Choose a supported campus to see the menu/).first());assert.equal(await page.getByRole('button',{name:/Add to cart:/}).count(),0);
  }
  report.checks.push('unknown/hidden restaurants, missing/invalid campus and unsupported coverage have honest recovery');
  await page.goto(origin+menuUrl);await visible(page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}));await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();await added();
  const original=await page.evaluate(key=>localStorage.getItem(key),backendKey);
  await page.getByRole('link',{name:'Browse restaurants',exact:true}).click();await page.getByLabel('Your campus',{exact:true}).selectOption('aau-5k');await visible(page.getByRole('heading',{name:'Restaurants for AAU 5K',exact:true}));assert.equal(await page.evaluate(key=>localStorage.getItem(key),backendKey),original);
  await page.getByRole('link',{name:'View menu for Synthetic Campus Kitchen',exact:true}).click();await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();const replace=page.getByRole('dialog',{name:'Replace your cart?',exact:true});await visible(replace);await page.keyboard.press('Escape');await replace.waitFor({state:'hidden'});assert.equal(await page.evaluate(key=>localStorage.getItem(key),backendKey),original);
  await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();await visible(replace);await page.getByRole('button',{name:'Replace cart and add item',exact:true}).evaluate(el=>{el.click();el.click();});await replace.waitFor({state:'hidden'});assert.equal((await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),backendKey)).campusId,'aau-5k');
  report.checks.push('browsing another campus preserves cart; campus replacement cancel/confirmation and duplicate guard work');

  const staffContext=await newContext(),staffPage=await staffContext.newPage();await staffPage.goto(origin+'/login');await staffPage.getByLabel('Email',{exact:true}).fill('catalog.browser.staff@example.test');await staffPage.getByLabel('Password',{exact:true}).fill(password);await staffPage.getByRole('button',{name:'Log in',exact:true}).click();await visible(staffPage.getByRole('heading',{name:'Your Menu',exact:true}));
  await staffPage.getByRole('button',{name:'Edit Synthetic Shiro',exact:true}).click();await staffPage.getByLabel('Price in birr (required)',{exact:true}).fill('198.75');await staffPage.getByRole('button',{name:'Save changes',exact:true}).click();await staffPage.getByRole('dialog').waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Refresh menu',exact:true}).click();await visible(page.getByText('198.75 ETB',{exact:true}));await openCart();await visible(page.getByText(/changed from 180.29 ETB to 198.75 ETB/));
  report.checks.push('real staff UI save appears in student menu refresh and cart repricing; no demo catalog fallback');
  const beforeOutage=await page.evaluate(key=>localStorage.getItem(key),backendKey);
  await page.route('**/api/public/restaurants/*/menu?*',route=>route.fulfill({status:503,contentType:'application/json',body:'{}'}));await page.getByRole('button',{name:'Recheck cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Cart not validated',exact:true}));assert.equal(await page.evaluate(key=>localStorage.getItem(key),backendKey),beforeOutage);assert.equal(await page.getByRole('link',{name:'Review delivery quote',exact:true}).getAttribute('href'),'/checkout');await shot('cart-unvalidated-1440');
  await page.reload();await visible(page.getByRole('heading',{name:'Cart not validated',exact:true}));assert.equal(await page.evaluate(key=>localStorage.getItem(key),backendKey),beforeOutage);await page.unroute('**/api/public/restaurants/*/menu?*');await page.getByRole('button',{name:'Recheck cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Cart checked against the current menu',exact:true}));
  report.checks.push('intercepted outage preserves saved contents across refresh, marks snapshots unvalidated, and rechecks read-only');
  await db.query('UPDATE restaurant_menu_items SET archived_at=now(),is_available=false WHERE id=$1',[shiro]);await page.getByRole('button',{name:'Recheck cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Your cart is empty',exact:true}));await visible(page.getByText(/was removed because it is no longer on the current menu/));
  await db.query('UPDATE restaurant_menu_items SET archived_at=NULL,is_available=true WHERE id=$1',[shiro]);await page.goto(origin+menuUrl);await visible(page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}));await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();await added();await openCart();await db.query("DELETE FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id='aau-4k'",[a]);await page.getByRole('button',{name:'Recheck cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Your cart is empty',exact:true}));
  report.checks.push('confirmed archival and coverage removal reconcile cart contents without stale availability');
  await page.evaluate(({legacyKey,backendKey})=>{localStorage.setItem(legacyKey,JSON.stringify({version:1,restaurantId:'demo-acacia-kitchen',campusId:'aau-4k',items:[]}));localStorage.setItem(backendKey,'{malformed');},{legacyKey,backendKey});await page.reload();await visible(page.getByRole('heading',{name:'Saved demo cart kept separate',exact:true}));await visible(page.getByText(/saved cart was malformed/));assert.equal(await page.evaluate(key=>localStorage.getItem(key),legacyKey)!==null,true);
  await page.getByRole('button',{name:'Discard old demo cart',exact:true}).click();await visible(page.getByRole('dialog',{name:'Discard old demo cart?',exact:true}));await page.keyboard.press('Escape');await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.evaluate(key=>localStorage.getItem(key),legacyKey)!==null,true);
  await page.getByRole('button',{name:'Discard old demo cart',exact:true}).click();await page.getByRole('dialog').getByRole('button',{name:'Discard old demo cart',exact:true}).click();await page.getByRole('dialog').waitFor({state:'hidden'});assert.equal(await page.evaluate(key=>localStorage.getItem(key),legacyKey),null);
  report.checks.push('malformed backend cart is not loaded; old demo data retained until accessible explicit discard');
  await page.route('**/api/public/restaurants?*',route=>route.fulfill({status:200,contentType:'application/json',body:'{"restaurants":null}'}));await page.goto(origin+'/browse?campus=aau-4k');await visible(page.getByText(/catalog returned malformed data/));assert.equal(await page.getByRole('link',{name:/View menu for/}).count(),0);await page.unroute('**/api/public/restaurants?*');await page.getByRole('button',{name:'Retry loading restaurants',exact:true}).click();await visible(page.getByRole('heading',{name:'No approved restaurants serving this campus yet',exact:true}));
  report.checks.push('malformed list produces visible error, no demo fallback; explicit retry returns genuine empty data');
  assert.equal(report.publicWrites,0);assert.equal(report.externalRequests.length,0);assert.equal(report.pageErrors.length,0);report.success=true;
} catch(error) {
  report.success=false;report.error=String(error.message).replaceAll(password,'[redacted]');report.failureStack=String(error.stack).replaceAll(password,'[redacted]');console.error(report.error);process.exitCode=1;
  if(page){report.failurePath=new URL(page.url()).pathname;report.failureText=(await page.locator('body').innerText()).replaceAll(password,'[redacted]');await page.screenshot({path:join(output,'browsing-failure.png'),fullPage:true});}
} finally {
  await browser?.close();await vite?.close();if(api)await new Promise(resolve=>api.close(resolve));db?.release();await pool?.end();if(cluster)await cluster.cleanup();
  await writeFile(join(output,'browsing-report.json'),JSON.stringify(report,null,2));console.log(`Public browsing report: ${join(output,'browsing-report.json')}`);
}
