import process from 'node:process';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { createApp } from '../src/app.js';
import { createAuth } from '../src/auth/http.js';
import { createPublicCatalogRouter } from '../src/public/catalog.js';
import { createMenuRouter } from '../src/restaurants/menu.js';
import { createProfileRouter } from '../src/restaurants/profile.js';
import { provisionAccount } from '../src/auth/provision.js';
import { assertDisposableTarget } from '../scripts/disposable-postgres.js';

const a = '19000000-0000-4000-8000-000000000001', b = '19000000-0000-4000-8000-000000000002', pending = '19000000-0000-4000-8000-000000000003', rejected = '19000000-0000-4000-8000-000000000004';
test('public PostgreSQL catalog approval, campus coverage and field isolation', async t => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL });
  const token = process.env.KILOEATS_TEST_RUN_TOKEN; assertDisposableTarget(config.db, token, `kiloeats-disposable:${token}`);
  const db = new pg.Client(config.db); await db.connect();
  assertDisposableTarget(config.db, token, (await db.query("SELECT shobj_description(oid,'pg_database') AS comment FROM pg_database WHERE datname=current_database()")).rows[0].comment);
  await migrate(db, config);
  await db.query("INSERT INTO restaurants(id,name,approval_status,location,opening_hours,cuisine_type,email) VALUES ($1,'Synthetic A','approved','Synthetic gate','Hours by arrangement','Ethiopian','private@example.test'),($2,'Synthetic B','approved',NULL,NULL,NULL,NULL),($3,'Synthetic Pending','pending',NULL,NULL,NULL,NULL),($4,'Synthetic Rejected','rejected',NULL,NULL,NULL,NULL)", [a,b,pending,rejected]);
  await db.query("INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ($1,'aau-4k'),($1,'aau-5k'),($2,'aau-6k'),($3,'aau-4k'),($4,'aau-4k')", [a,b,pending,rejected]);
  const items = (await db.query("INSERT INTO restaurant_menu_items(restaurant_id,name,description,price_minor,is_available,archived_at) VALUES ($1,'Synthetic Shiro','Chickpea stew',18029,true,NULL),($1,'Synthetic Tibs','Sauteed meat',25000,false,NULL),($1,'Archived Firfir','Injera dish',0,false,now()),($2,'Synthetic B Food','Other restaurant',0,true,NULL),($3,'Pending Food','Not public',0,true,NULL) RETURNING id,name", [a,b,pending])).rows;
  const itemId = items.find(item => item.name === 'Synthetic Shiro').id;
  const password = 'Synthetic catalog test password 2026';
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic A staff', email: 'catalog.staff@example.test', password, restaurantId: a });
  const pool = createPool(config), authConfig = loadAuthConfig({ TRUSTED_ORIGINS: 'http://localhost:5173', SESSION_COOKIE_SECURE: 'false' }, 'test');
  const auth = createAuth({ pool, config: authConfig }); let privateLoads = 0;
  const originalLoad = auth.loadSession; auth.loadSession = (...args) => { privateLoads++; return originalLoad(...args); };
  const app = createApp({ auth, catalog: createPublicCatalogRouter({ pool, config: authConfig }), menus: createMenuRouter({ pool, auth, config: authConfig }), profiles: createProfileRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true });
  const server = app.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await pool.end(); await db.end(); });
  const base = `http://127.0.0.1:${server.address().port}`, get = path => fetch(base + '/api/public' + path, { headers: { Connection: 'close' } });
  const menu = (id = a, campus = 'aau-4k') => get(`/restaurants/${id}/menu?campus=${campus}`);
  await t.test('supported campuses come from the database and need no session', async () => {
    const response = await get('/campuses'); assert.equal(response.status,200); assert.equal(response.headers.get('set-cookie'),null);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.deepEqual((await response.json()).campuses.map(c => c.id),['aau-4k','aau-5k','aau-6k','yared-music-school']); assert.equal(privateLoads,0);
  });
  await t.test('all four campuses filter approved restaurants using actual coverage, including genuine empty results', async () => {
    for (const [campus, expected] of [['aau-4k',[a]],['aau-5k',[a]],['aau-6k',[b]],['yared-music-school',[]]]) {
      const response = await get(`/restaurants?campus=${campus}`); assert.equal(response.status,200);
      const data = await response.json(); assert.equal(data.campusId,campus); assert.deepEqual(data.restaurants.map(r => r.id),expected);
    }
  });
  await t.test('public restaurant coverage/business fields are whitelisted, without contact/account/approval/version internals', async () => {
    const data = await (await get('/restaurants?campus=aau-4k')).json();
    assert.deepEqual(Object.keys(data.restaurants[0]).sort(),['id','name','location','openingHours','cuisineType','campusIds'].sort());
    assert.deepEqual(data.restaurants[0].campusIds,['aau-4k','aau-5k']);
    const text = JSON.stringify(data); for (const value of ['private@example.test','password','memberships','verification','operationKey','approvalStatus','profileVersion']) assert.ok(!text.includes(value));
  });
  await t.test('menus exclude archived/foreign items but include unavailable items and exact integer ETB prices', async () => {
    const response = await menu(); assert.equal(response.status,200); const data = await response.json();
    assert.deepEqual(Object.keys(data).sort(),['campusId','restaurant','items'].sort());
    assert.deepEqual(data.items.map(item => item.name),['Synthetic Shiro','Synthetic Tibs']); assert.equal(data.items[1].isAvailable,false); assert.equal(data.items[0].priceMinor,18029);
    for (const item of data.items) assert.deepEqual(Object.keys(item).sort(),['id','name','description','priceMinor','image','isAvailable'].sort());
    assert.equal(privateLoads,0);
  });
  await t.test('unknown/unapproved restaurants are indistinguishable, and unsupported coverage is explicit', async () => {
    for (const id of [pending,rejected,'not-a-uuid','19000000-0000-4000-8000-000000000099']) {
      const response = await menu(id); assert.equal(response.status,404); assert.equal((await response.json()).error.code,'RESTAURANT_NOT_FOUND');
    }
    const response = await menu(a,'aau-6k'); assert.equal(response.status,409); assert.equal((await response.json()).error.code,'CAMPUS_NOT_SERVED');
  });
  await t.test('missing, duplicate, unknown and extra query values do not masquerade as empty lists', async () => {
    for (const path of ['/restaurants','/restaurants?campus=aau-4k&campus=aau-5k','/restaurants?campus=aau-4k&role=admin','/campuses?anything=1']) assert.equal((await get(path)).status,400);
    const response = await get('/restaurants?campus=unknown-campus'); assert.equal(response.status,404); assert.equal((await response.json()).error.code,'CAMPUS_NOT_FOUND');
  });
  await t.test('coverage removal and approval changes take effect on subsequent public reads', async () => {
    await db.query("DELETE FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id='aau-4k'",[a]); assert.equal((await menu()).status,409);
    assert.deepEqual((await (await get('/restaurants?campus=aau-4k')).json()).restaurants,[]);
    await db.query("INSERT INTO restaurant_campuses VALUES ($1,'aau-4k')",[a]); await db.query("UPDATE restaurants SET approval_status='pending' WHERE id=$1",[a]); assert.equal((await menu()).status,404);
    await db.query("UPDATE restaurants SET approval_status='approved' WHERE id=$1",[a]); assert.equal((await menu()).status,200);
  });
  await t.test('authenticated staff item updates appear immediately in the public menu without altering the public contract', async () => {
    let cookie='',csrf='';
    const request = async (path,body) => {
      const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Connection:'close',Origin:'http://localhost:5173',...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json','X-CSRF-Token':csrf}:{})},body:body?JSON.stringify(body):undefined});
      if(response.headers.get('set-cookie'))cookie=response.headers.get('set-cookie').split(';')[0];return response;
    };
    csrf=(await (await request('/auth/csrf')).json()).csrfToken;
    const login=await request('/auth/login',{email:'catalog.staff@example.test',password});assert.equal(login.status,200);csrf=(await login.json()).csrfToken;
    const update=await fetch(base+`/api/restaurants/${a}/menu-items/${itemId}`,{method:'PATCH',headers:{Connection:'close',Origin:'http://localhost:5173',Cookie:cookie,'Content-Type':'application/json','X-CSRF-Token':csrf},body:JSON.stringify({version:1,name:'Synthetic updated Shiro',description:'Updated chickpea stew',priceMinor:19999,image:'',isAvailable:false})}); assert.equal(update.status,200);
    const data=await (await menu()).json(); assert.equal(data.items[0].name,'Synthetic updated Shiro');assert.equal(data.items[0].priceMinor,19999);assert.equal(data.items[0].isAvailable,false);
    const before=await db.query('SELECT idle_expires_at FROM sessions ORDER BY token_hash');
    const publicResponse=await fetch(base+'/api/public/restaurants?campus=aau-4k',{headers:{Cookie:cookie,Connection:'close'}});assert.equal(publicResponse.status,200);assert.equal(publicResponse.headers.get('set-cookie'),null);
    assert.deepEqual((await db.query('SELECT idle_expires_at FROM sessions ORDER BY token_hash')).rows,before.rows);
  });
  await t.test('catalog database failure is an HTTP error, never successful empty data', async () => {
    const failing = createApp({ catalog:createPublicCatalogRouter({ pool:{ query:async()=>{throw new Error('Synthetic private SQL failure');} },config:authConfig }),checkReadiness:async()=>false }).listen(0,'127.0.0.1'); await once(failing,'listening');
    try { const response=await fetch(`http://127.0.0.1:${failing.address().port}/api/public/campuses`,{headers:{Connection:'close'}});assert.equal(response.status,500);assert.ok(!(await response.text()).includes('Synthetic private')); }
    finally {await new Promise(resolve=>failing.close(resolve));}
  });
});
