import process from 'node:process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createAuth } from '../src/auth/http.js';
import { createApp } from '../src/app.js';
import { createDeliveryRouter } from '../src/delivery/routes.js';
import { configureDelivery } from '../src/delivery/configure.js';
import { hashPassword } from '../src/auth/passwords.js';
import { provisionAccount } from '../src/auth/provision.js';
import { assertDisposableTarget,freePort } from '../scripts/disposable-postgres.js';
const origin='http://localhost:5173',password='Synthetic delivery test password 2026',root='/api/student/delivery';
function browser(base){let cookie='',csrf='';return{
  async request(path,{method='GET',body,headers={}}={}){const r=await fetch(base+path,{method,headers:{Connection:'close',Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf}),...headers},body:body===undefined?undefined:JSON.stringify(body)});const next=r.headers.get('set-cookie');if(next)cookie=next.split(';')[0];return r;},
  async login(email){csrf=(await(await this.request('/auth/csrf')).json()).csrfToken;const r=await this.request('/auth/login',{method:'POST',body:{email,password}});assert.equal(r.status,200);csrf=(await r.json()).csrfToken;},cookie:()=>cookie,
};}
test('persistent delivery configuration and authoritative owned quotes',async t=>{
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL}),token=process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db,token,`kiloeats-disposable:${token}`);const pool=createPool(config),db=await pool.connect();assertDisposableTarget(config.db,token,(await db.query("SELECT shobj_description(oid,'pg_database') AS comment FROM pg_database WHERE datname=current_database()")).rows[0].comment);await migrate(db,config);
  const restaurant=randomUUID(),otherRestaurant=randomUUID(),item=randomUUID(),otherItem=randomUUID(),unavailable=randomUUID(),archived=randomUUID();
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Quote Kitchen','approved'),($2,'Synthetic Other Kitchen','approved')",[restaurant,otherRestaurant]);await db.query("INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ($1,'aau-4k'),($2,'aau-5k')",[restaurant,otherRestaurant]);
  await db.query("INSERT INTO restaurant_menu_items(id,restaurant_id,name,description,price_minor,is_available,archived_at) VALUES ($1,$2,'Synthetic Shiro','Synthetic fixture meal',12345,true,NULL),($3,$4,'Other meal','Synthetic fixture meal',1,true,NULL),($5,$2,'Unavailable meal','Synthetic fixture meal',1,false,NULL),($6,$2,'Archived meal','Synthetic fixture meal',1,false,clock_timestamp())",[item,restaurant,otherItem,otherRestaurant,unavailable,archived]);
  const hash=await hashPassword(password);const makeStudent=async(email,status='verified')=>{const {rows:[u]}=await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ($1,'Synthetic Quote Student','student','active',$2) RETURNING id",[email,hash]);await db.query("INSERT INTO student_profiles(user_id,campus_id,verification_status) VALUES ($1,'aau-4k',$2)",[u.id,status]);return u.id;};
  const studentId=await makeStudent('quote.student@example.test');await makeStudent('quote.other@example.test');await makeStudent('quote.unverified@example.test','pending');await provisionAccount(db,config,{action:'create-admin',name:'Synthetic Quote Admin',email:'quote.admin@example.test',password});await provisionAccount(db,config,{action:'create-staff',name:'Synthetic Quote Staff',email:'quote.staff@example.test',password});
  const authConfig=loadAuthConfig({TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'},'test'),auth=createAuth({pool,config:authConfig}),logs=[];
  const server=createApp({auth,delivery:createDeliveryRouter({pool,auth,config:authConfig}),checkReadiness:async()=>true,reportError:message=>logs.push(message)}).listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));db.release();await pool.end();});
  const base=`http://127.0.0.1:${server.address().port}`,s=browser(base),other=browser(base),unverified=browser(base),admin=browser(base),staff=browser(base),guest=browser(base);
  for(const [c,email]of [[s,'quote.student@example.test'],[other,'quote.other@example.test'],[unverified,'quote.unverified@example.test'],[admin,'quote.admin@example.test'],[staff,'quote.staff@example.test']])await c.login(email);
  const destinations=(c=s,campus='aau-4k')=>c.request(`${root}/destinations?restaurantId=${restaurant}&campusId=${campus}`);
  let dropoff,delivery;
  const payload=(patch={})=>({source:'backend',schemaVersion:2,restaurantId:restaurant,campusId:'aau-4k',dropoffId:dropoff?.id,items:[{itemId:item,quantity:2}],...patch});
  const quote=(patch={},client=s,headers={})=>client.request(root+'/quotes',{method:'POST',body:payload(patch),headers});
  const create=async()=>{const r=await quote();assert.equal(r.status,200);return(await r.json()).quote;};
  const read=async(id,c=s)=>{const r=await c.request(`${root}/quotes/${id}`);assert.equal(r.status,200);return(await r.json()).quote;};
  await t.test('no delivery configuration or default free destinations is seeded',async()=>{assert.equal((await db.query('SELECT count(*) FROM campus_dropoffs')).rows[0].count,'0');assert.deepEqual((await(await destinations()).json()).destinations,[]);});
  await t.test('guarded config validates campus, duplicate names, approval, coverage, fees and explicit versioned changes',async()=>{
    const input={action:'create-dropoff',campusId:'aau-4k',name:'Synthetic test drop-off; not a real location',active:true};dropoff=await configureDelivery(db,config,input);
    await assert.rejects(configureDelivery(db,config,input),e=>e.code==='DELIVERY_CONFIG_EXISTS');await assert.rejects(configureDelivery(db,{...config,mode:'production'},input));await assert.rejects(configureDelivery(db,config,{...input,name:'Another',campusId:'unknown'}));
    for(const feeMinor of [-1,10000,0.5])await assert.rejects(configureDelivery(db,config,{action:'create-fee',restaurantId:restaurant,dropoffId:dropoff.id,feeMinor,active:true,assessmentConfirmed:true}));
    const command={action:'create-fee',restaurantId:restaurant,dropoffId:dropoff.id,feeMinor:9999,active:true,assessmentConfirmed:true};await assert.rejects(configureDelivery(db,config,{...command,restaurantId:otherRestaurant}));
    delivery=await configureDelivery(db,config,command);await assert.rejects(configureDelivery(db,config,command),e=>e.code==='DELIVERY_CONFIG_EXISTS');await assert.rejects(configureDelivery(db,config,{...command,action:'update-fee',id:delivery.id,version:2}),e=>e.code==='DELIVERY_CONFIG_CONFLICT');
    assert.equal((await(await destinations()).json()).destinations.length,1);
    await db.query("UPDATE restaurants SET approval_status='pending' WHERE id=$1",[restaurant]);await assert.rejects(configureDelivery(db,config,{...command,action:'update-fee',id:delivery.id,version:1}));await db.query("UPDATE restaurants SET approval_status='approved' WHERE id=$1",[restaurant]);
    await assert.rejects(db.query('UPDATE restaurant_delivery_configs SET fee_minor=10000 WHERE id=$1',[delivery.id]),e=>e.code==='23514');
  });
  await t.test('guest, admin and staff cannot quote; pending student destinations read but quotes denied',async()=>{
    for(const [client,status]of [[guest,401],[admin,403],[staff,403]]){assert.equal((await destinations(client)).status,status);assert.equal((await quote({},client)).status,status);}
    assert.equal((await destinations(unverified)).status,200);assert.equal((await quote({},unverified)).status,403);
  });
  await t.test('CSRF/origins, spoofed totals/identity, unsafe quantities and duplicate items are rejected',async()=>{
    for(const headers of [{'X-CSRF-Token':''},{Origin:''},{Origin:'https://external.invalid'}])assert.equal((await quote({},s,headers)).status,403);
    for(const patch of [{studentId},{totalMinor:1},{prices:[]},{contactPhone:'not accepted'},{items:[]},{items:[{itemId:item,quantity:0}]},{items:[{itemId:item,quantity:1.5}]},{items:[{itemId:item,quantity:Number.MAX_SAFE_INTEGER+1}]},{items:[{itemId:item,quantity:1,unitPriceMinor:0}]},{items:[{itemId:item,quantity:1},{itemId:item,quantity:1}]}])assert.equal((await quote(patch)).status,400);
    for(const id of [otherItem,unavailable,archived,randomUUID()])assert.equal((await quote({items:[{itemId:id,quantity:1}]})).status,409);
    assert.equal((await quote({items:[{itemId:item,quantity:Number.MAX_SAFE_INTEGER}]})).status,400);
  });
  await t.test('current canonical prices/quantities and explicit fee calculate exact totals without personal data',async()=>{
    const q=await create();assert.equal(q.subtotalMinor,24690);assert.equal(q.deliveryFeeMinor,9999);assert.equal(q.totalMinor,34689);assert.equal(q.items[0].itemId,item);assert.equal(q.items[0].quantity,2);assert.equal(q.status,'valid');assert.equal(q.studentId,studentId);assert.ok(Date.parse(q.expiresAt)>Date.parse(q.createdAt));
    const text=JSON.stringify(q);for(const key of ['recipient','phone','handoff','password','csrf','email'])assert.ok(!text.toLowerCase().includes(key));assert.deepEqual(await read(q.id),q);assert.equal((await other.request(`${root}/quotes/${q.id}`)).status,404);
    assert.equal((await s.request(`${root}/quotes/${randomUUID()}`)).status,404);
  });
  await t.test('explicit zero is valid, unconfigured and inactive destinations are unavailable',async()=>{
    await db.query('UPDATE restaurant_delivery_configs SET fee_minor=0 WHERE id=$1',[delivery.id]);assert.equal((await create()).deliveryFeeMinor,0);
    await db.query('UPDATE restaurant_delivery_configs SET is_active=false WHERE id=$1',[delivery.id]);assert.deepEqual((await(await destinations()).json()).destinations,[]);assert.equal((await quote()).status,409);await db.query('UPDATE restaurant_delivery_configs SET is_active=true WHERE id=$1',[delivery.id]);
    await db.query('UPDATE campus_dropoffs SET is_active=false WHERE id=$1',[dropoff.id]);assert.equal((await quote()).status,409);await db.query('UPDATE campus_dropoffs SET is_active=true WHERE id=$1',[dropoff.id]);assert.equal((await quote({dropoffId:randomUUID()})).status,409);
  });
  await t.test('catalog price, availability and archival changes invalidate saved quotes and next quote uses current prices',async()=>{
    const q=await create();await db.query('UPDATE restaurant_menu_items SET price_minor=12346 WHERE id=$1',[item]);assert.ok((await read(q.id)).invalidReasons.includes('CATALOG_CHANGED'));assert.equal((await create()).subtotalMinor,24692);
    await db.query('UPDATE restaurant_menu_items SET is_available=false WHERE id=$1',[item]);assert.equal((await quote()).status,409);await db.query('UPDATE restaurant_menu_items SET is_available=true WHERE id=$1',[item]);
    await db.query('UPDATE restaurant_menu_items SET is_available=false,archived_at=clock_timestamp() WHERE id=$1',[item]);assert.equal((await quote()).status,409);await db.query('UPDATE restaurant_menu_items SET is_available=true,archived_at=NULL WHERE id=$1',[item]);
  });
  await t.test('destination/config versions, approval changes, coverage removal/recreation and expiry are detected',async()=>{
    let q=await create();await db.query('UPDATE restaurant_delivery_configs SET fee_minor=3300 WHERE id=$1',[delivery.id]);assert.ok((await read(q.id)).invalidReasons.includes('DELIVERY_CHANGED'));
    q=await create();await db.query("UPDATE campus_dropoffs SET name='Synthetic renamed drop-off' WHERE id=$1",[dropoff.id]);assert.ok((await read(q.id)).invalidReasons.includes('DESTINATION_CHANGED'));
    q=await create();await db.query("DELETE FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id='aau-4k'",[restaurant]);assert.equal((await quote()).status,409);assert.ok((await read(q.id)).invalidReasons.includes('COVERAGE_CHANGED'));await db.query("INSERT INTO restaurant_campuses(restaurant_id,campus_id) VALUES ($1,'aau-4k')",[restaurant]);assert.ok((await read(q.id)).invalidReasons.includes('COVERAGE_CHANGED'));
    q=await create();await db.query("UPDATE restaurants SET approval_status='rejected' WHERE id=$1",[restaurant]);assert.equal((await quote()).status,404);assert.ok((await read(q.id)).invalidReasons.includes('RESTAURANT_CHANGED'));await db.query("UPDATE restaurants SET approval_status='approved' WHERE id=$1",[restaurant]);
    q=await create();await db.query("UPDATE delivery_quotes SET created_at=clock_timestamp()-interval '20 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[q.id]);assert.equal((await read(q.id)).status,'expired');assert.equal((await destinations(s,'aau-5k')).status,409);
  });
  await t.test('verification/account changes affect existing sessions and cannot reuse old verified quotes',async()=>{
    const q=await create();await db.query("UPDATE student_profiles SET verification_status='rejected' WHERE user_id=$1",[studentId]);assert.equal((await quote()).status,403);assert.equal((await s.request(`${root}/quotes/${q.id}`)).status,403);await db.query("UPDATE student_profiles SET verification_status='verified' WHERE user_id=$1",[studentId]);assert.ok((await read(q.id)).invalidReasons.includes('VERIFICATION_CHANGED'));
    await db.query("UPDATE users SET account_status='disabled' WHERE id=$1",[studentId]);assert.equal((await quote()).status,401);assert.equal((await destinations()).status,401);await db.query("UPDATE users SET account_status='active' WHERE id=$1",[studentId]);await s.login('quote.student@example.test');
  });
  await t.test('failed item snapshot insert rolls back the entire quote',async()=>{
    const before=(await db.query('SELECT count(*) FROM delivery_quotes')).rows[0].count;await db.query("CREATE FUNCTION fail_delivery_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic quote rollback probe'; END $$; CREATE TRIGGER fail_delivery_probe BEFORE INSERT ON delivery_quote_items FOR EACH ROW EXECUTE FUNCTION fail_delivery_probe()");
    try{assert.equal((await quote()).status,500);}finally{await db.query('DROP TRIGGER fail_delivery_probe ON delivery_quote_items; DROP FUNCTION fail_delivery_probe()');}assert.equal((await db.query('SELECT count(*) FROM delivery_quotes')).rows[0].count,before);assert.deepEqual(logs,['Unexpected server error.']);
  });
  await t.test('quotes/configuration persist across actual backend restart with the existing student session',async()=>{
    const expected=await create(),port=await freePort(),child=spawn(process.execPath,['src/server.js'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL,TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false',STUDENT_MANUAL_REVIEW_POLICY:'disabled'}});
    try{await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server startup failed');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout')),5000);timer.unref();})]);const r=await fetch(`http://127.0.0.1:${port}${root}/quotes/${expected.id}`,{headers:{Cookie:s.cookie(),Origin:origin,Connection:'close'}});assert.equal(r.status,200);assert.deepEqual((await r.json()).quote,expected);}finally{if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}}
  });
});
