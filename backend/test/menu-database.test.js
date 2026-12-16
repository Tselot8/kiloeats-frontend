import process from 'node:process';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { loadConfig } from '../src/config.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { createAuth } from '../src/auth/http.js';
import { createApp } from '../src/app.js';
import { createMenuRouter } from '../src/restaurants/menu.js';
import { randomUUID } from 'node:crypto';
import { provisionAccount } from '../src/auth/provision.js';
import { hashPassword } from '../src/auth/passwords.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';

const origin = 'http://localhost:5173', password = 'Synthetic profile password 2026';
const a = '17000000-0000-4000-8000-000000000001', b = '17000000-0000-4000-8000-000000000002';
const path = (id) => `/api/restaurants/${id}/menu-items`;
function browser(base) {
  let cookie = '', csrf = '';
  return {
    async request(url, { method = 'GET', body, headers = {} } = {}) {
      const response = await fetch(base + url, { method, headers: { Connection: 'close', Origin: origin,
        ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(['POST', 'PATCH'].includes(method) ? { 'X-CSRF-Token': csrf } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
      const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0];
      return response;
    },
    async login(email) {
      const proof = await this.request('/auth/csrf'); assert.equal(proof.status, 200); csrf = (await proof.json()).csrfToken;
      const response = await this.request('/auth/login', { method: 'POST', body: { email, password } });
      assert.equal(response.status, 200); const data = await response.json(); csrf = data.csrfToken; return data.identity;
    },
    cookie: () => cookie,
  };
}

const fields = { name: 'Shiro', description: 'Synthetic chickpea stew with injera', priceMinor: 18029, image: '', isAvailable: true };
test('PostgreSQL-backed menu ownership, concurrency and creation receipts', async (t) => {
  const config = loadConfig({ NODE_ENV: 'test', DATABASE_URL: process.env.KILOEATS_TEST_DATABASE_URL });
  const token = process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db, token, `kiloeats-disposable:${token}`);
  const db = new pg.Client(config.db); await db.connect();
  const marker = (await db.query("SELECT shobj_description(oid, 'pg_database') AS comment FROM pg_database WHERE datname = current_database()")).rows[0].comment;
  assertDisposableTarget(config.db, token, marker); await migrate(db, config);
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic A','approved'),($2,'Synthetic B','approved')", [a,b]);
  const staff = await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic A', email: 'menu.a@example.test', password, restaurantId: a });
  const other = await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic B', email: 'menu.b@example.test', password, restaurantId: b });
  await provisionAccount(db, config, { action: 'create-staff', name: 'Synthetic A Colleague', email: 'menu.colleague@example.test', password, restaurantId: a });
  await provisionAccount(db, config, { action: 'create-admin', name: 'Synthetic Admin', email: 'menu.admin@example.test', password });
  const student = (await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ('menu.student@example.test','Synthetic Student','student','active',$1) RETURNING id", [await hashPassword(password)])).rows[0];
  await db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')", [student.id]);
  const pool = createPool(config), logs = [], authConfig = loadAuthConfig({ TRUSTED_ORIGINS: origin, SESSION_COOKIE_SECURE: 'false' }, 'test');
  const auth = createAuth({ pool, config: authConfig });
  const server = createApp({ auth, menus: createMenuRouter({ pool, auth, config: authConfig }), checkReadiness: async () => true, reportError: (message) => logs.push(message) }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await pool.end(); await db.end(); });
  const base = `http://127.0.0.1:${server.address().port}`, staffA = browser(base), staffB = browser(base), colleague = browser(base);
  await staffA.login('menu.a@example.test'); await staffB.login('menu.b@example.test'); await colleague.login('menu.colleague@example.test');
  const create = (client = staffA, id = a, key = randomUUID(), values = fields) => client.request(path(id), { method: 'POST', body: { operationKey: key, ...values } });
  const edit = (item, patch = {}, client = staffA, id = a) => client.request(`${path(id)}/${item.id}`, { method: 'PATCH', body: { ...fields, version: item.version, ...patch } });
  const archive = (item, client = staffA, id = a) => client.request(`${path(id)}/${item.id}/archive`, { method: 'POST', body: { version: item.version } });
  const operation = (key, client = staffA, id = a) => client.request(`/api/restaurants/${id}/menu-operations/${key}`);
  const list = async (client = staffA, id = a) => (await (await client.request(path(id))).json()).items;
  let current, creationKey;
  await t.test('approved staff see a genuine empty list; guests, students, admins and other staff are denied', async () => {
    assert.deepEqual(await list(), []);
    for (const [email, status] of [[null,401],['menu.student@example.test',403],['menu.admin@example.test',403],['menu.b@example.test',403]]) {
      const client = browser(base); if (email) await client.login(email);
      assert.equal((await client.request(path(a))).status,status); assert.equal((await create(client)).status,status);
      assert.equal((await operation(randomUUID(),client)).status,status);
    }
  });
  await t.test('create returns database-generated stable IDs and exact minor units; equal names remain distinct', async () => {
    creationKey = randomUUID(); const first = await create(staffA,a,creationKey); assert.equal(first.status,201); current=(await first.json()).item;
    assert.equal(current.priceMinor,18029); assert.equal(current.version,1); assert.equal(current.restaurantId,a);
    const second=(await (await create()).json()).item; assert.notEqual(second.id,current.id); assert.equal(second.name,current.name);
    assert.equal((await list()).length,2);
  });
  await t.test('concurrent duplicate creation keys create one item and return the persisted receipt', async () => {
    const key=randomUUID(), before=(await list()).length;
    const replies=await Promise.all([create(staffA,a,key),create(staffA,a,key),create(staffA,a,key)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,200,201]);
    const data=await Promise.all(replies.map(r=>r.json())); assert.deepEqual(data[1],data[0]); assert.deepEqual(data[2],data[0]);
    assert.equal((await list()).length,before+1); assert.equal((await db.query('SELECT count(*) FROM restaurant_menu_creations WHERE operation_key=$1',[key])).rows[0].count,'1');
  });
  await t.test('operation keys are actor/restaurant scoped and reject changed payloads', async () => {
    const key=randomUUID(); const saved=(await (await create(staffA,a,key)).json()).item;
    assert.equal((await create(staffA,a,key,{...fields,priceMinor:19000})).status,409);
    assert.equal((await operation(key,colleague)).status,404);
    assert.equal((await create(colleague,a,key)).status,201); assert.equal((await create(staffB,b,key)).status,201);
    assert.equal((await operation(key,staffB)).status,403);
    assert.equal((await (await operation(key)).json()).item.id,saved.id);
  });
  await t.test('unknown/privileged fields and invalid prices, strings, images, types and versions are rejected', async () => {
    const before=await list();
    for (const patch of [{id:randomUUID()},{restaurantId:b},{ownerId:other.userId},{version:2},{archived:true},{campusIds:['aau-4k']},{approvalStatus:'approved'},
      {priceMinor:-1},{priceMinor:1.2},{priceMinor:2147483648},{priceMinor:'18000'},{isAvailable:'true'},{image:'https://user:secret@example.test/a.jpg'},
      {image:'javascript:alert(1)'},{name:'x'.repeat(121)},{description:''}]) assert.equal((await create(staffA,a,randomUUID(),{...fields,...patch})).status,400);
    assert.equal((await archive({...current,version:0})).status,400); assert.deepEqual(await list(),before);
  });
  await t.test('all writes require current CSRF proof and a trusted Origin', async () => {
    for (const headers of [{'X-CSRF-Token':''},{'X-CSRF-Token':'x'.repeat(43)},{Origin:''},{Origin:'https://external.invalid'}]) {
      for (const [url,method,body] of [[path(a),'POST',{operationKey:randomUUID(),...fields}],[`${path(a)}/${current.id}`,'PATCH',{version:current.version,...fields}],[`${path(a)}/${current.id}/archive`,'POST',{version:current.version}]]) assert.equal((await staffA.request(url,{method,body,headers})).status,403);
    }
    const preflight=await staffA.request(path(a),{method:'OPTIONS',headers:{'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-csrf-token'}});
    assert.equal(preflight.status,204); assert.equal(preflight.headers.get('access-control-allow-methods'),'GET, POST, PATCH');
  });
  await t.test('cross-restaurant item reads, edits and archive requests never leak or change another restaurant', async () => {
    assert.equal((await staffB.request(`${path(b)}/${current.id}`)).status,404);
    assert.equal((await edit(current,{},staffB,b)).status,404); assert.equal((await archive(current,staffB,b)).status,404);
    assert.equal((await edit(current,{},staffB,a)).status,403); assert.equal((await archive(current,staffB,a)).status,403);
    assert.equal((await staffA.request(`${path(a)}/not-an-id`)).status,404);
  });
  await t.test('edit returns canonical fields, increments version and affects only the stable ID', async () => {
    const response=await edit(current,{name:' Shiro updated ',priceMinor:20001,isAvailable:false}); assert.equal(response.status,200);
    current=(await response.json()).item; assert.equal(current.name,'Shiro updated'); assert.equal(current.priceMinor,20001); assert.equal(current.isAvailable,false); assert.equal(current.version,2);
    assert.ok((await list()).some(item=>item.id!==current.id&&item.name==='Shiro'));
  });
  await t.test('stale concurrent edits and archives have a single winner without overwriting fields', async () => {
    const replies=await Promise.all([edit(current,{name:'Concurrent edit'}),archive(current)]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    current=(await (await staffA.request(`${path(a)}/${current.id}`)).json()).item;
    const key=randomUUID(); current=(await (await create(staffA,a,key)).json()).item;
  });
  await t.test('archival retains its record, removes active listing and rejects later edits or repeat archive', async () => {
    const original=current, response=await archive(current); assert.equal(response.status,200); current=(await response.json()).item;
    assert.equal(current.archived,true); assert.equal(current.isAvailable,false); assert.equal(current.version,original.version+1);
    assert.ok(!(await list()).some(item=>item.id===current.id));
    assert.equal((await archive(original)).status,409); assert.equal((await edit(current)).status,409);
    assert.deepEqual((await (await staffA.request(`${path(a)}/${current.id}`)).json()).item,current);
  });
  await t.test('creation receipt stays original after edits; reconciliation returns current canonical state', async () => {
    // This fixture must not depend on which edit/archive won the preceding race.
    const receiptKey=randomUUID(); creationKey=receiptKey;
    const created=await create(staffA,a,receiptKey); assert.equal(created.status,201);
    const initial=(await created.json()).item;
    const updated=(await (await edit(initial,{name:'Changed after creation'})).json()).item;
    assert.equal((await (await create(staffA,a,receiptKey)).json()).item.name,fields.name);
    assert.equal((await (await operation(receiptKey)).json()).item.name,updated.name);
    await archive(updated); assert.equal((await (await operation(receiptKey)).json()).item.archived,true);
    assert.equal((await operation(randomUUID())).status,404);
  });
  await t.test('creation and receipt roll back together, with the same key usable after a confirmed failure', async () => {
    const key=randomUUID(), before=(await list()).length;
    await db.query(`CREATE FUNCTION public.fail_menu_receipt_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic rollback probe'; END $$;
      CREATE TRIGGER fail_menu_receipt_probe BEFORE INSERT ON restaurant_menu_creations FOR EACH ROW EXECUTE FUNCTION public.fail_menu_receipt_probe()`);
    try { assert.equal((await create(staffA,a,key)).status,500); }
    finally { await db.query('DROP TRIGGER fail_menu_receipt_probe ON restaurant_menu_creations; DROP FUNCTION fail_menu_receipt_probe()'); }
    assert.equal((await list()).length,before); assert.equal((await operation(key)).status,404);
    assert.equal((await create(staffA,a,key)).status,201); assert.deepEqual(logs,['Unexpected server error.']);
  });
  await t.test('SQL constraints reject negative prices, orphan restaurants and identity reassignment', async () => {
    await assert.rejects(db.query('INSERT INTO restaurant_menu_items(restaurant_id,name,description,price_minor) VALUES ($1,$2,$3,-1)',[a,'Bad','Synthetic']),e=>e.code==='23514');
    await assert.rejects(db.query('INSERT INTO restaurant_menu_items(restaurant_id,name,description,price_minor) VALUES ($1,$2,$3,0)',[randomUUID(),'Bad','Synthetic']),e=>e.code==='23503');
    await assert.rejects(db.query('UPDATE restaurant_menu_items SET restaurant_id=$2 WHERE id=$1',[current.id,b]),e=>e.code==='P0001');
  });
  await t.test('revoked membership, pending restaurant and disabled account deny reads and writes', async () => {
    for (const state of ['membership','restaurant','account']) {
      if(state==='membership') await db.query("UPDATE restaurant_staff_memberships SET approval_status='rejected' WHERE user_id=$1",[staff.userId]);
      if(state==='restaurant') await db.query("UPDATE restaurants SET approval_status='pending' WHERE id=$1",[a]);
      if(state==='account') await db.query("UPDATE users SET account_status='disabled' WHERE id=$1",[staff.userId]);
      const status=state==='account'?401:403;
      assert.equal((await staffA.request(path(a))).status,status); assert.equal((await create()).status,status); assert.equal((await edit(current)).status,status); assert.equal((await archive(current)).status,status); assert.equal((await operation(creationKey)).status,status);
      if(state==='membership') await db.query("UPDATE restaurant_staff_memberships SET approval_status='approved' WHERE user_id=$1",[staff.userId]);
      if(state==='restaurant') await db.query("UPDATE restaurants SET approval_status='approved' WHERE id=$1",[a]);
      if(state==='account') {await db.query("UPDATE users SET account_status='active' WHERE id=$1",[staff.userId]);await staffA.login('menu.a@example.test');}
    }
  });
  await t.test('membership revocation while a creation waits on its restaurant is rechecked transactionally', async () => {
    const locker=await pool.connect(); await locker.query('BEGIN'); await locker.query('SELECT id FROM restaurants WHERE id=$1 FOR UPDATE',[a]);
    const key=randomUUID(), pending=create(staffA,a,key);
    try {
      let blocked=false; const deadline=Date.now()+2500;
      while(Date.now()<deadline) { blocked=(await db.query("SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'SELECT id, name,%FROM public.restaurants%') AS blocked")).rows[0].blocked; if(blocked)break; await new Promise(resolve=>setTimeout(resolve,10)); }
      assert.equal(blocked,true); await db.query("UPDATE restaurant_staff_memberships SET approval_status='rejected' WHERE user_id=$1",[staff.userId]);
    } finally {await locker.query('ROLLBACK');locker.release();}
    assert.equal((await pending).status,403); await db.query("UPDATE restaurant_staff_memberships SET approval_status='approved' WHERE user_id=$1",[staff.userId]); assert.equal((await operation(key)).status,404);
  });
  await t.test('menu items, sessions and operation receipts persist across actual Node server restarts', async () => {
    const items=await list();
    for(let restart=0;restart<2;restart++) {
      const port=await freePort(), child=spawn(process.execPath,['src/server.js'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL,TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'}});
      try {
        await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Startup failed');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timed out')),5000);timer.unref();})]);
        for(const [url,check] of [[path(a),data=>assert.deepEqual(data.items,items)],[`/api/restaurants/${a}/menu-operations/${creationKey}`,data=>assert.equal(data.item.archived,true)]]) {
          const response=await fetch(`http://127.0.0.1:${port}${url}`,{headers:{Cookie:staffA.cookie(),Origin:origin,Connection:'close'}}); assert.equal(response.status,200);check(await response.json());
        }
      } finally {if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}}
    }
  });
});
