import process from 'node:process';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath,pathToFileURL } from 'node:url';
import { createDisposablePostgres,freePort } from '../scripts/disposable-postgres.js';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createAuth } from '../src/auth/http.js';
import { createRestaurantOrderRouter } from '../src/orders/restaurant.js';
import { createApp } from '../src/app.js';
import { createStudentOrderRouter } from '../src/orders/submission.js';
import { createDeliveryRouter } from '../src/delivery/routes.js';
import { createPublicCatalogRouter } from '../src/public/catalog.js';
import { configureDelivery } from '../src/delivery/configure.js';
import { provisionAccount } from '../src/auth/provision.js';
import { hashPassword } from '../src/auth/passwords.js';
// ORDER_SUBMISSION_BROWSER_FIXTURE: all drop-offs/fees/accounts are fictional and confined to a marked temporary database.
const output=process.env.KILOEATS_BROWSER_OUTPUT||await mkdtemp(join(tmpdir(),'kiloeats-order-browser-'));
const password='Synthetic delivery browser password 2026',report={checks:[],screenshots:[],externalRequests:[],pageErrors:[],viewportChecks:[],quoteWrites:0,deliveryReads:0,orderWrites:0};
let cluster,pool,db,api,vite,browser,page;
try{
  if(!process.env.PLAYWRIGHT_MODULE_PATH)throw new Error('Set PLAYWRIGHT_MODULE_PATH to an existing local playwright/index.mjs.');
  const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE_PATH).href),{createServer}=await import(new URL('../../node_modules/vite/dist/node/index.js',import.meta.url));
  cluster=await createDisposablePostgres();const config=loadConfig({NODE_ENV:'test',DATABASE_URL:cluster.databases.test});pool=createPool(config);db=await pool.connect();await migrate(db,config);
  const restaurant=randomUUID(),item=randomUUID(),frontPort=await freePort(),apiPort=await freePort(),origin=`http://127.0.0.1:${frontPort}`,campuses=['aau-4k','aau-5k','aau-6k','yared-music-school'];
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Delivery Kitchen','approved')",[restaurant]);for(const campus of campuses)await db.query('INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ($1,$2)',[restaurant,campus]);
  await db.query("INSERT INTO restaurant_menu_items(id,restaurant_id,name,description,price_minor,image_url) VALUES ($1,$2,'Synthetic Shiro','Chickpea stew with injera',18029,$3)",[item,restaurant,`${origin}/src/images/ethiopian/shiro-photo.jpg`]);
  const hash=await hashPassword(password);for(const [i,width]of [360,390,768,1440].entries()){const {rows:[user]}=await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ($1,$2,'student','active',$3) RETURNING id",[`delivery.${width}@example.test`,`Synthetic Delivery Student ${width}`,hash]);await db.query("INSERT INTO student_profiles(user_id,campus_id,verification_status) VALUES ($1,$2,'verified')",[user.id,campuses[i]]);}
  const {rows:[pending]}=await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ('delivery.pending@example.test','Synthetic Pending Student','student','active',$1) RETURNING id",[hash]);await db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')",[pending.id]);
  await provisionAccount(db,config,{action:'create-admin',name:'Synthetic Delivery Admin',email:'delivery.admin@example.test',password});await provisionAccount(db,config,{action:'create-staff',name:'Synthetic Delivery Staff',email:'delivery.staff@example.test',password});
  const authConfig=loadAuthConfig({TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'},'test'),auth=createAuth({pool,config:authConfig});api=createApp({restaurantOrders:createRestaurantOrderRouter({pool,auth,config:authConfig}),auth,studentOrders:createStudentOrderRouter({pool,auth,config:authConfig}),delivery:createDeliveryRouter({pool,auth,config:authConfig}),catalog:createPublicCatalogRouter({pool,config:authConfig}),checkReadiness:async()=>true}).listen(apiPort,'127.0.0.1');await once(api,'listening');
  vite=await createServer({root:fileURLToPath(new URL('../../',import.meta.url)),logLevel:'silent',server:{host:'127.0.0.1',port:frontPort,strictPort:true,proxy:{'^/auth(?:/|$)':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false},'^/api(?:/|$)':{target:`http://127.0.0.1:${apiPort}`,changeOrigin:false}}}});await vite.listen();browser=await chromium.launch({channel:'msedge',headless:true});
  const context=async()=>{const c=await browser.newContext();await c.route('**/*',async route=>{const url=new URL(route.request().url());if(['http:','https:'].includes(url.protocol)&&url.origin!==origin){report.externalRequests.push(url.origin+url.pathname);await route.abort();}else await route.continue();});return c;};
  const setup=async c=>{const p=await c.newPage();p.on('pageerror',error=>report.pageErrors.push(error.message));p.on('request',r=>{const path=new URL(r.url()).pathname;if(path==='/api/student/orders'&&r.method()==='POST')report.orderWrites++;if(path.startsWith('/api/student/delivery/')){if(r.method()==='POST')report.quoteWrites++;if(r.method()==='GET')report.deliveryReads++;}});return p;};
  const visible=locator=>locator.first().waitFor({state:'visible',timeout:15000});
  const overflow=async name=>{assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,name);report.viewportChecks.push(name);};
  const shot=async name=>{await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(output,`${name}.png`),fullPage:true});report.screenshots.push(`${name}.png`);};
  const login=async(email)=>{await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Log in',exact:true}).click();};
  const checkbox=()=>page.getByLabel('I reviewed the current food prices, destination, delivery fee and total.',{exact:true});
  for(const [i,width]of [360,390,768,1440].entries()){
    const c=await context();page=await setup(c);await page.setViewportSize({width,height:900});const campus=campuses[i];
    const destination=await configureDelivery(db,config,{action:'create-dropoff',campusId:campus,name:`Synthetic receipt drop-off ${width}`,active:true});await configureDelivery(db,config,{action:'create-fee',restaurantId:restaurant,dropoffId:destination.id,feeMinor:3300,active:true,assessmentConfirmed:true});
    await page.goto(origin+`/restaurant/${restaurant}?campus=${campus}`);await page.getByRole('button',{name:'Add to cart: Synthetic Shiro',exact:true}).click();await visible(page.getByText('No order was placed.',{exact:false}));await page.getByRole('link',{name:/^Cart \(/}).click();await visible(page.getByRole('heading',{name:'Cart checked against the current menu',exact:true}));
    await page.getByRole('link',{name:'Review delivery quote',exact:true}).click();await visible(page.getByRole('heading',{name:'Log in required',exact:true}));await page.getByRole('link',{name:'Go to shared login',exact:true}).click();await login(`delivery.${width}@example.test`);await visible(page.getByLabel('Supported drop-off (required)',{exact:true}));
    await page.getByLabel('Supported drop-off (required)',{exact:true}).selectOption(destination.id);await page.getByRole('button',{name:'Request delivery quote',exact:true}).click();await visible(page.getByRole('heading',{name:'Recipient and handoff',exact:true}));
    const place=()=>page.getByRole('button',{name:'Place order \u00b7 Cash on delivery',exact:true});assert.equal(await place().isDisabled(),true);await checkbox().check();await place().click();await visible(page.locator('#order-recipientName-error'));assert.equal(report.orderWrites,i*2);
    await page.getByLabel('Recipient name (required)',{exact:true}).fill('Synthetic Recipient');await page.getByLabel('Contact phone (required)',{exact:true}).fill('+000 000 0000');await page.getByLabel('Handoff instructions (optional)',{exact:true}).fill('Synthetic handoff only');
    const before=await page.evaluate(()=>localStorage.getItem('kiloeats.cart.v2'));
    // A confirmed rejection retains the exact draft and cart. It is not retried automatically.
    await page.route('**/api/student/orders',route=>route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:{code:'INVALID_ORDER'}})}));let writes=report.orderWrites;await place().click();await visible(page.getByText('The order details were rejected.',{exact:false}));assert.equal(report.orderWrites,writes+1);assert.equal(await page.getByLabel('Recipient name (required)',{exact:true}).inputValue(),'Synthetic Recipient');assert.equal(await page.evaluate(()=>localStorage.getItem('kiloeats.cart.v2')),before);await page.unroute('**/api/student/orders');
    await overflow(`checkout-${width}`);await shot(`checkout-${width}`);
    if(width===1440)await page.evaluate(()=>{const remove=Storage.prototype.removeItem;window.syntheticRecoveryCleanupFailure=true;Storage.prototype.removeItem=function(key){if(key.startsWith('kiloeats.order-recovery.')&&window.syntheticRecoveryCleanupFailure)throw new Error('Synthetic cleanup failure');return remove.call(this,key);};});
    writes=report.orderWrites;
    if(width<768){
      // Commit once, drop its response, and refresh with identifiers only.
      await page.route('**/api/student/orders',async route=>{const response=await route.fetch();assert.equal(response.status(),200);await route.abort('failed');});await place().dblclick();await visible(page.getByRole('heading',{name:'Recover order result',exact:true}));assert.equal(report.orderWrites,writes+1);await page.unroute('**/api/student/orders');
      const stored=await page.evaluate(()=>JSON.stringify({local:{...localStorage},session:{...sessionStorage}}));assert.equal(/Synthetic Recipient|000 000|handoffInstructions|recipientName|contactPhone|password|csrf/i.test(stored),false);assert.equal(await page.evaluate(()=>localStorage.getItem('kiloeats.cart.v2')),before);
      await page.reload();await visible(page.getByRole('button',{name:'Check order result',exact:true}));assert.equal(report.orderWrites,writes+1);
      if(width===390){await page.getByRole('link',{name:'Return to cart',exact:true}).click();await visible(page.getByRole('heading',{name:'Cart checked against the current menu',exact:true}));await page.getByLabel('Quantity',{exact:true}).fill('2');await page.getByRole('button',{name:'Update quantity for Synthetic Shiro',exact:true}).click();await page.getByRole('link',{name:'Recover order result',exact:true}).click();}
      await page.getByRole('button',{name:'Check order result',exact:true}).focus();assert.equal(await page.evaluate(()=>document.activeElement.textContent),'Check order result');await page.keyboard.press('Enter');
    }else{
      await page.route('**/api/student/orders',async route=>{const response=await route.fetch();await new Promise(resolve=>setTimeout(resolve,250));await route.fulfill({response});});await place().dblclick();await page.unroute('**/api/student/orders');
    }
    await visible(page.getByRole('heading',{name:'Order receipt',exact:true}));await visible(page.getByText('Order confirmed \u00b7 Pending',{exact:true}));assert.equal(report.orderWrites,writes+1);
    if(width===390){assert.notEqual(await page.evaluate(()=>localStorage.getItem('kiloeats.cart.v2')),before);await visible(page.getByText('A newer or in-progress cart was kept.',{exact:true}));}else{await page.waitForFunction(()=>localStorage.getItem('kiloeats.cart.v2')===null);}
    assert.equal((await db.query('SELECT count(*) FROM student_orders WHERE student_id=(SELECT id FROM users WHERE email=$1)',[`delivery.${width}@example.test`])).rows[0].count,'1');
    if(width===1440){await visible(page.getByRole('button',{name:'Retry recovery-reference cleanup',exact:true}));assert.equal(report.pageErrors.length,0);await page.evaluate(()=>{window.syntheticRecoveryCleanupFailure=false;});await page.getByRole('button',{name:'Retry recovery-reference cleanup',exact:true}).click();await page.getByRole('button',{name:'Retry recovery-reference cleanup',exact:true}).waitFor({state:'hidden'});assert.equal(report.orderWrites,writes+1);}
    const ref=page.url();await overflow(`receipt-${width}`);await shot(`receipt-${width}`);await page.reload();await visible(page.getByText('Order confirmed \u00b7 Pending',{exact:true}));assert.equal(page.url(),ref);assert.equal(report.orderWrites,writes+1);
    assert.equal(await page.getByRole('link',{name:'View your order',exact:true}).count(),1);assert.equal(await page.getByRole('link',{name:'All your orders',exact:true}).count(),1);await c.close();report.checks.push(`Cart, login, quote, validation, retained failure, single submission, receipt/recovery and refresh at ${width}px`);
  }
  for(const [email,title]of [['delivery.pending@example.test','Student verification required'],['delivery.staff@example.test','Access denied'],['delivery.admin@example.test','Access denied']]){
    const c=await context();page=await setup(c);await page.goto(origin+'/login?returnTo=%2Fcheckout');await login(email);await visible(page.getByRole('heading',{name:email.includes('pending')?'Account & verification':email.includes('staff')?'Your Menu':'Student verification',exact:true}));await page.goto(origin+'/checkout');const reads=report.deliveryReads,writes=report.quoteWrites;await visible(page.getByRole('heading',{name:title,exact:true}));assert.equal(report.deliveryReads,reads);assert.equal(report.quoteWrites,writes);await c.close();
  }
  assert.equal(report.externalRequests.length,0);assert.equal(report.pageErrors.length,0);report.success=true;
}catch(error){report.success=false;report.error=String(error.message).replaceAll(password,'[redacted]');report.failureStack=String(error.stack).replaceAll(password,'[redacted]');console.error(report.error);process.exitCode=1;if(page&&!page.isClosed()){report.failurePath=new URL(page.url()).pathname;report.failureText=(await page.locator('body').innerText()).replaceAll(password,'[redacted]');await page.screenshot({path:join(output,'order-submission-failure.png'),fullPage:true});}}
finally{await browser?.close();await vite?.close();if(api)await new Promise(resolve=>api.close(resolve));db?.release();await pool?.end();if(cluster)await cluster.cleanup();await writeFile(join(output,'order-submission-report.json'),JSON.stringify(report,null,2));console.log(`Order submission browser report: ${join(output,'order-submission-report.json')}`);}
