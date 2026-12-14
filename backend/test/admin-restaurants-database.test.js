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
import { createProfileRouter } from '../src/restaurants/profile.js';
import { createPublicCatalogRouter } from '../src/public/catalog.js';
import { createAdminRestaurantRouter } from '../src/admin/restaurants.js';
import { randomUUID } from 'node:crypto';
import { provisionAccount } from '../src/auth/provision.js';
import { hashPassword } from '../src/auth/passwords.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';

const origin = 'http://localhost:5173', password = 'Synthetic profile password 2026';
const a = '17000000-0000-4000-8000-000000000001', b = '17000000-0000-4000-8000-000000000002';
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

const c='20000000-0000-4000-8000-000000000003',self='20000000-0000-4000-8000-000000000004';
test('durable admin restaurant review, membership and audit authorization',async t=>{
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL}),token=process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db,token,`kiloeats-disposable:${token}`);const db=new pg.Client(config.db);await db.connect();
  assertDisposableTarget(config.db,token,(await db.query("SELECT shobj_description(oid,'pg_database') AS comment FROM pg_database WHERE datname=current_database()")).rows[0].comment);await migrate(db,config);
  await db.query("INSERT INTO restaurants(id,name,approval_status) VALUES ($1,'Synthetic Pending A','pending'),($2,'Synthetic Approved B','approved'),($3,'Synthetic Pending C','pending'),($4,'Synthetic Related Record','pending')",[a,b,c,self]);
  await db.query("INSERT INTO restaurant_campuses VALUES ($1,'aau-4k'),($2,'aau-5k')",[a,b]);
  const admin=await provisionAccount(db,config,{action:'create-admin',name:'Synthetic Admin A',email:'admin.a@example.test',password});
  await provisionAccount(db,config,{action:'create-admin',name:'Synthetic Admin B',email:'admin.b@example.test',password});
  const staff=await provisionAccount(db,config,{action:'create-staff',name:'Synthetic Staff A',email:'access.staff.a@example.test',password});
  const disabled=await provisionAccount(db,config,{action:'create-staff',name:'Synthetic Disabled Staff',email:'access.staff.disabled@example.test',password});await db.query("UPDATE users SET account_status='disabled' WHERE id=$1",[disabled.userId]);
  const student=(await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ('access.student@example.test','Synthetic Student','student','active',$1) RETURNING id",[await hashPassword(password)])).rows[0];await db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')",[student.id]);
  await db.query('UPDATE restaurants SET applicant_user_id=$2 WHERE id=$1',[self,admin.userId]);
  const pool=createPool(config),logs=[],authConfig=loadAuthConfig({TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'},'test'),auth=createAuth({pool,config:authConfig});
  const server=createApp({auth,adminRestaurants:createAdminRestaurantRouter({pool,auth,config:authConfig}),profiles:createProfileRouter({pool,auth,config:authConfig}),menus:createMenuRouter({pool,auth,config:authConfig}),catalog:createPublicCatalogRouter({pool,config:authConfig}),checkReadiness:async()=>true,reportError:message=>logs.push(message)}).listen(0,'127.0.0.1');await once(server,'listening');
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await pool.end();await db.end();});
  const base=`http://127.0.0.1:${server.address().port}`,first=browser(base),second=browser(base),staffClient=browser(base);
  await first.login('admin.a@example.test');await second.login('admin.b@example.test');await staffClient.login('access.staff.a@example.test');
  const root=id=>`/api/admin/restaurants/${id}`;
  const detail=async(id=a,client=first)=>(await (await client.request(root(id))).json());
  const decide=(id,version,decision='approved',reason='',client=first)=>client.request(root(id)+'/review',{method:'POST',body:{version,decision,reason}});
  const assign=(id,version=0,userId=staff.userId,client=first)=>client.request(root(id)+'/memberships',{method:'POST',body:{version,userId,reason:'Explicit synthetic assignment'}});
  const revoke=(id,version,userId=staff.userId,client=first)=>client.request(root(id)+`/memberships/${userId}/revoke`,{method:'POST',body:{version,reason:'Synthetic access no longer needed'}});
  const counts=async()=>(await db.query('SELECT count(*) FROM restaurant_access_audit')).rows[0].count;
  await t.test('guests, students and staff cannot list, view, discover staff or mutate admin records',async()=>{
    for(const [email,status]of [[null,401],['access.student@example.test',403],['access.staff.a@example.test',403]]){
      const client=browser(base);if(email)await client.login(email);
      for(const url of ['/api/admin/restaurants','/api/admin/staff-accounts',root(a)])assert.equal((await client.request(url)).status,status);
      assert.equal((await decide(a,1,'approved','',client)).status,status);assert.equal((await assign(a,0,staff.userId,client)).status,status);assert.equal((await revoke(a,1,staff.userId,client)).status,status);
    }
  });
  await t.test('admin reads recorded states, no invented applications and no passwords/session/evidence/contact data',async()=>{
    const records=await(first.request('/api/admin/restaurants'));assert.equal(records.status,200);assert.equal((await records.json()).restaurants.length,4);
    const data=await detail();assert.equal(data.restaurant.status,'pending');assert.equal(data.restaurant.version,1);assert.deepEqual(data.memberships,[]);assert.deepEqual(data.audit,[]);
    const text=JSON.stringify(data);for(const key of ['password','hash','token','csrf','email','evidence','applicantId'])assert.ok(!text.includes(key));
    const accounts=(await(await first.request('/api/admin/staff-accounts')).json()).accounts;assert.deepEqual(accounts.map(row=>row.id),[staff.userId]);assert.deepEqual(Object.keys(accounts[0]).sort(),['id','name']);
  });
  await t.test('all mutations require current CSRF and trusted origin',async()=>{
    for(const headers of [{'X-CSRF-Token':''},{'X-CSRF-Token':'x'.repeat(43)},{Origin:''},{Origin:'https://external.invalid'}]){
      for(const [url,body]of [[root(a)+'/review',{version:1,decision:'approved'}],[root(b)+'/memberships',{version:0,userId:staff.userId}],[root(b)+`/memberships/${staff.userId}/revoke`,{version:1,reason:'Synthetic revocation reason'}]])assert.equal((await first.request(url,{method:'POST',body,headers})).status,403);
    }
  });
  await t.test('self-review blocks applicant-related decisions without claiming unknown legacy applicants',async()=>{
    const row=await detail(self);assert.equal(row.restaurant.selfReviewBlocked,true);assert.equal((await decide(self,row.restaurant.version)).status,403);assert.equal((await detail()).restaurant.selfReviewBlocked,false);assert.equal(await counts(),'0');
    await assert.rejects(db.query("INSERT INTO restaurant_staff_memberships(user_id,restaurant_id,approval_status) VALUES ($1,$2,'approved')",[admin.userId,b]),error=>error.code==='23503');
  });
  await t.test('invalid/privileged fields and missing useful rejection reasons are rejected without changes',async()=>{
    for(const patch of [{role:'admin'},{actorId:admin.userId},{applicant_user_id:staff.userId},{campusIds:['aau-5k']},{approval_status:'approved'},{id:b},{decision:'pending'},{version:0}])assert.equal((await first.request(root(a)+'/review',{method:'POST',body:{version:1,decision:'approved',...patch}})).status,400);
    for(const reason of ['', 'short','x'.repeat(1001)])assert.equal((await decide(a,1,'rejected',reason)).status,400);assert.equal((await detail()).restaurant.status,'pending');assert.equal(await counts(),'0');
  });
  await t.test('approval is durable and affects public visibility but does not assign staff',async()=>{
    assert.deepEqual((await(await fetch(base+'/api/public/restaurants?campus=aau-4k')).json()).restaurants,[]);
    const response=await decide(a,1);assert.equal(response.status,200);const data=await response.json();assert.equal(data.restaurant.status,'approved');assert.equal(data.restaurant.version,2);assert.deepEqual(data.memberships,[]);
    assert.equal(data.audit[0].actorId,admin.userId);assert.equal(data.audit[0].action,'restaurant-approved');assert.equal(data.audit[0].version,2);assert.ok(Date.parse(data.audit[0].at));
    assert.equal((await(await fetch(base+'/api/public/restaurants?campus=aau-4k')).json()).restaurants[0].id,a);assert.equal((await staffClient.request(`/api/restaurants/${a}/profile`)).status,403);
    assert.equal((await decide(a,2,'rejected','Cannot reopen a final record')).status,409);
  });
  await t.test('rejection requires a reason and final/stale decisions do not create duplicate audit rows',async()=>{
    const response=await decide(c,1,'rejected','Synthetic business record needs correction');assert.equal(response.status,200);const data=await response.json();assert.equal(data.restaurant.status,'rejected');assert.equal(data.audit[0].reason,'Synthetic business record needs correction');
    assert.equal((await decide(c,1)).status,409);assert.equal((await decide(c,2)).status,409);assert.equal((await detail(c)).audit.length,1);
  });
  await t.test('concurrent reviewers have one winner and one audit decision',async()=>{
    const id=randomUUID();await db.query("INSERT INTO restaurants(id,name) VALUES ($1,'Synthetic Concurrent Record')",[id]);
    const replies=await Promise.all([decide(id,1),decide(id,1,'rejected','Synthetic competing rejection',second)]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);assert.equal((await detail(id)).audit.length,1);
  });
  await t.test('assignment only accepts active existing staff and approved restaurants; roles never change',async()=>{
    for(const userId of [student.id,admin.userId,disabled.userId,randomUUID()])assert.ok([400,403].includes((await assign(a,0,userId)).status));
    assert.equal((await assign(c)).status,400);
    assert.equal((await first.request(root(a)+'/memberships',{method:'POST',body:{version:0,userId:staff.userId,role:'restaurant-staff'}})).status,400);
    assert.equal((await db.query('SELECT role FROM users WHERE id=$1',[student.id])).rows[0].role,'student');
    const replies=await Promise.all([assign(a),assign(a,0,staff.userId,second)]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);const data=await detail();assert.equal(data.memberships[0].status,'approved');assert.equal(data.memberships[0].version,1);assert.equal(data.audit.filter(row=>row.action==='staff-assigned').length,1);
    assert.equal((await staffClient.request(`/api/restaurants/${a}/profile`)).status,200);assert.equal((await staffClient.request(`/api/restaurants/${a}/menu-items`)).status,200);assert.equal((await staffClient.request(`/api/restaurants/${b}/profile`)).status,403);
  });
  await t.test('revocation stops current profile/menu access; stale or duplicate revocation cannot append another decision',async()=>{
    assert.equal((await revoke(a,0)).status,400);const response=await revoke(a,1);assert.equal(response.status,200);const data=await response.json();assert.equal(data.memberships[0].revoked,true);assert.equal(data.memberships[0].version,2);assert.equal(data.audit.at(-1).action,'staff-revoked');
    for(const suffix of ['profile','menu-items'])assert.equal((await staffClient.request(`/api/restaurants/${a}/${suffix}`)).status,403);
    assert.equal((await revoke(a,1)).status,409);assert.equal((await revoke(a,2)).status,409);assert.equal((await assign(a,0)).status,409);assert.equal((await assign(a,2)).status,200);assert.equal((await detail()).memberships[0].version,3);
  });
  await t.test('audit failure rolls back review status/version and membership inserts in the same transaction',async()=>{
    const id=randomUUID();await db.query("INSERT INTO restaurants(id,name) VALUES ($1,'Synthetic Rollback Record')",[id]);const before=await counts();
    await db.query("CREATE FUNCTION public.fail_access_audit_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic audit rollback probe'; END $$; CREATE TRIGGER fail_access_audit_probe BEFORE INSERT ON restaurant_access_audit FOR EACH ROW EXECUTE FUNCTION public.fail_access_audit_probe()");
    try{assert.equal((await decide(id,1)).status,500);assert.equal((await assign(b)).status,500);}finally{await db.query('DROP TRIGGER fail_access_audit_probe ON restaurant_access_audit; DROP FUNCTION fail_access_audit_probe()');}
    assert.equal((await detail(id)).restaurant.version,1);assert.equal((await detail(id)).restaurant.status,'pending');assert.deepEqual((await detail(b)).memberships,[]);assert.equal(await counts(),before);assert.deepEqual(logs,['Unexpected server error.','Unexpected server error.']);
  });
  await t.test('audit records are append-only for update/delete/truncate',async()=>{
    const before=await counts();for(const sql of ["UPDATE restaurant_access_audit SET reason='changed'",'DELETE FROM restaurant_access_audit','TRUNCATE restaurant_access_audit'])await assert.rejects(db.query(sql),error=>error.code==='P0001');assert.equal(await counts(),before);
  });
  await t.test('local provisioner preserves account creation and records explicit membership grants without credentials',async()=>{
    await provisionAccount(db,config,{action:'assign-staff',userId:staff.userId,restaurantId:b});const data=await detail(b);assert.equal(data.audit[0].actorKind,'local-provisioning');assert.equal(data.audit[0].actorId,null);assert.equal(data.audit[0].targetUserId,staff.userId);assert.ok(!JSON.stringify(data).includes(password));
    const before=await counts();await provisionAccount(db,config,{action:'assign-staff',userId:staff.userId,restaurantId:b});assert.equal(await counts(),before);
  });
  await t.test('disabled/demoted admins lose all reads/mutations with persisted sessions',async()=>{
    for(const change of ['disabled','demoted']){
      await db.query(change==='disabled'?"UPDATE users SET account_status='disabled' WHERE id=$1":"UPDATE users SET role='restaurant-staff' WHERE id=$1",[admin.userId]);
      const status=change==='disabled'?401:403;for(const url of ['/api/admin/restaurants','/api/admin/staff-accounts',root(a)])assert.equal((await first.request(url)).status,status);assert.equal((await assign(b,1)).status,status);assert.equal((await revoke(a,3)).status,status);
      await db.query("UPDATE users SET role='admin',account_status='active' WHERE id=$1",[admin.userId]);await first.login('admin.a@example.test');
    }
  });
  await t.test('reviews, memberships and audit survive actual backend process restart',async()=>{
    const expected=await detail();const port=await freePort(),child=spawn(process.execPath,['src/server.js'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL,TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'}});
    try{await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server startup failed');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout')),5000);timer.unref();})]);const response=await fetch(`http://127.0.0.1:${port}${root(a)}`,{headers:{Cookie:first.cookie(),Origin:origin,Connection:'close'}});assert.equal(response.status,200);assert.deepEqual(await response.json(),expected);}
    finally{if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}}
  });
});
