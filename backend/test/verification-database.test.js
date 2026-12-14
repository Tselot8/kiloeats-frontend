import process from 'node:process';
import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { loadConfig } from '../src/config.js';
import { loadAuthConfig } from '../src/auth/config.js';
import { createPool } from '../src/db.js';
import { migrate } from '../src/migrations.js';
import { createAuth } from '../src/auth/http.js';
import { createApp } from '../src/app.js';
import { createVerificationRouter } from '../src/verification/routes.js';
import { loadVerificationPolicy } from '../src/verification/policy.js';
import { provisionAccount } from '../src/auth/provision.js';
import { hashPassword } from '../src/auth/passwords.js';
import { requireVerifiedStudent } from '../src/auth/access.js';
import { assertDisposableTarget, freePort } from '../scripts/disposable-postgres.js';
const origin='http://localhost:5173',password='Synthetic verification password 2026',own='/api/student/verification',root='/api/admin/student-verifications';
function browser(base){let cookie='',csrf='';return{
  async request(path,{method='GET',body,headers={}}={}){const response=await fetch(base+path,{method,headers:{Connection:'close',Origin:origin,...(cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json','X-CSRF-Token':csrf}),...headers},body:body===undefined?undefined:JSON.stringify(body)});const next=response.headers.get('set-cookie');if(next)cookie=next.split(';')[0];return response;},
  async login(email){csrf=(await(await this.request('/auth/csrf')).json()).csrfToken;const response=await this.request('/auth/login',{method:'POST',body:{email,password}});assert.equal(response.status,200);csrf=(await response.json()).csrfToken;},cookie:()=>cookie,
};}
test('persistent student requests and atomic policy-controlled reviews',async t=>{
  const config=loadConfig({NODE_ENV:'test',DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL}),token=process.env.KILOEATS_TEST_RUN_TOKEN;
  assertDisposableTarget(config.db,token,`kiloeats-disposable:${token}`);const pool=createPool(config),db=await pool.connect();
  assertDisposableTarget(config.db,token,(await db.query("SELECT shobj_description(oid,'pg_database') AS comment FROM pg_database WHERE datname=current_database()")).rows[0].comment);await migrate(db,config);
  const admin=await provisionAccount(db,config,{action:'create-admin',name:'Synthetic Reviewer',email:'reviewer@example.test',password});await provisionAccount(db,config,{action:'create-staff',name:'Synthetic Staff',email:'review.staff@example.test',password});
  const hash=await hashPassword(password);const student=async email=>{const {rows:[user]}=await db.query("INSERT INTO users(email,display_name,role,account_status,password_hash) VALUES ($1,'Synthetic Student','student','active',$2) RETURNING id",[email,hash]);await db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')",[user.id]);return user.id;};
  const studentId=await student('review.student@example.test');await student('other.student@example.test');
  const authConfig=loadAuthConfig({TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false'},'test'),auth=createAuth({pool,config:authConfig}),logs=[];
  const serve=enabled=>{
    const verification=express.Router();verification.use(createVerificationRouter({pool,auth,config:authConfig,policy:loadVerificationPolicy(enabled?{STUDENT_MANUAL_REVIEW_POLICY:'local-external-attestation-v1'}:{},'test')}));
    // An isolated permission probe, never mounted by the application server.
    verification.get('/test/verified',auth.loadSession,requireVerifiedStudent,(_req,res)=>res.json({allowed:true}));
    return createApp({auth,verification,checkReadiness:async()=>true,reportError:message=>logs.push(message)}).listen(0,'127.0.0.1');
  };
  const server=serve(false),enabled=serve(true);await Promise.all([once(server,'listening'),once(enabled,'listening')]);const base=`http://127.0.0.1:${server.address().port}`;
  t.after(async()=>{await Promise.all([server,enabled].map(s=>new Promise(resolve=>s.close(resolve))));db.release();await pool.end();});
  const s=browser(base),other=browser(base),a=browser(base),staff=browser(base),guest=browser(base),approved=browser(`http://127.0.0.1:${enabled.address().port}`);
  await s.login('review.student@example.test');await other.login('other.student@example.test');await a.login('reviewer@example.test');await approved.login('reviewer@example.test');await staff.login('review.staff@example.test');
  const state=async(client=s)=>(await(await client.request(own)).json());
  const submit=(version=1,client=s,extra={})=>client.request(own+'/requests',{method:'POST',body:{version,...extra}});
  const decide=(id,version=1,client=a,patch={})=>client.request(`${root}/${id}/review`,{method:'POST',body:{version,decision:'rejected',reason:'Synthetic request needs review clarification',enrollmentAttested:false,...patch}});
  let first,second;
  await t.test('ownership is session-derived; guests/staff/admin denied student routes; students/staff denied admin',async()=>{
    for(const [client,status]of [[guest,401],[staff,403],[a,403]]){assert.equal((await client.request(own)).status,status);assert.equal((await submit(1,client)).status,status);}
    for(const [client,status]of [[guest,401],[s,403],[staff,403]])for(const path of [root,`${root}/${randomUUID()}`])assert.equal((await client.request(path)).status,status);
    assert.equal((await s.request(own+'?studentId='+studentId)).status,400);assert.equal((await s.request(own+'/'+studentId)).status,404);
  });
  await t.test('privileged fields, evidence and CSRF/origin misuse are rejected',async()=>{
    for(const key of ['studentId','campusId','verification','reviewer','document','idNumber','role'])assert.equal((await submit(1,s,{[key]:'forbidden'})).status,400);
    for(const headers of [{'X-CSRF-Token':''},{Origin:'https://external.invalid'},{Origin:''}])assert.equal((await s.request(own+'/requests',{method:'POST',body:{version:1},headers})).status,403);
    assert.equal((await state()).attempts.length,0);
  });
  await t.test('concurrent/duplicate submission creates one pending attempt, identity reflects commit and other student sees none',async()=>{
    const replies=await Promise.all([submit(),submit()]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);const data=await state();first=data.attempts[0];assert.equal(data.verification.status,'pending');assert.equal(data.verification.version,2);assert.equal(first.number,1);assert.equal(first.previousAttemptId,null);
    assert.equal((await state(other)).attempts.length,0);assert.equal((await(await s.request('/auth/me')).json()).verification.status,'pending');
    assert.equal((await s.request('/api/test/verified')).status,403);
    for(const key of ['password','hash','token','email','actorId','document'])assert.ok(!JSON.stringify(data).includes(key));
    assert.equal((await submit(2)).status,409);
  });
  await t.test('approval blocked by default and requires explicit attestation and useful note when enabled',async()=>{
    const patch={decision:'verified',enrollmentAttested:true,reason:'Synthetic enrollment checked outside app'};
    const denied=await decide(first.id,1,a,patch);assert.equal(denied.status,403);assert.equal((await denied.json()).error.code,'MANUAL_REVIEW_DISABLED');
    for(const extra of [{enrollmentAttested:false},{reason:'short'},{actorId:admin.userId},{verification:'verified'}])assert.equal((await decide(first.id,1,approved,{...patch,...extra})).status,400);
    assert.equal((await state()).verification.status,'pending');
  });
  await t.test('rejection validates note, version, CSRF and atomically preserves review history',async()=>{
    assert.equal((await decide(first.id,1,a,{reason:'short'})).status,400);assert.equal((await decide(first.id,2)).status,409);
    assert.equal((await a.request(`${root}/${first.id}/review`,{method:'POST',headers:{'X-CSRF-Token':''},body:{version:1,decision:'rejected',reason:'Synthetic rejection clarification',enrollmentAttested:false}})).status,403);
    assert.equal((await decide(first.id)).status,200);let data=await state();assert.equal(data.verification.status,'rejected');assert.equal(data.attempts[0].version,2);assert.equal(data.attempts[0].review.decision,'rejected');assert.equal((await decide(first.id)).status,409);
    assert.equal((await submit(data.verification.version)).status,200);data=await state();second=data.attempts[1];assert.equal(second.previousAttemptId,first.id);assert.equal(data.attempts[0].review.reason,'Synthetic request needs review clarification');
  });
  await t.test('audit insertion failure rolls back decision, profile and versions',async()=>{
    const before=await state();await db.query("CREATE FUNCTION fail_verification_review_probe() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic review rollback'; END $$; CREATE TRIGGER fail_verification_review_probe BEFORE INSERT ON student_verification_reviews FOR EACH ROW EXECUTE FUNCTION fail_verification_review_probe()");
    try{assert.equal((await decide(second.id)).status,500);}finally{await db.query('DROP TRIGGER fail_verification_review_probe ON student_verification_reviews; DROP FUNCTION fail_verification_review_probe()');}
    assert.deepEqual(await state(),before);assert.deepEqual(logs,['Unexpected server error.']);
  });
  await t.test('concurrent decisions have one winner, no stale overwrite, committed verification reaches existing session',async()=>{
    const replies=await Promise.all([decide(second.id,1,approved,{decision:'verified',enrollmentAttested:true,reason:'Synthetic enrollment checked outside app'}),decide(second.id)]);assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    const data=await state();assert.equal(data.attempts[1].version,2);assert.equal((await db.query('SELECT count(*) FROM student_verification_reviews WHERE attempt_id=$1',[second.id])).rows[0].count,'1');assert.equal((await(await s.request('/auth/me')).json()).verification.status,data.verification.status);
    const target=await student('approved.student@example.test'),c=browser(base);await c.login('approved.student@example.test');await submit(1,c);const pending=(await state(c)).attempts[0];assert.equal((await c.request('/api/test/verified')).status,403);assert.equal((await decide(pending.id,1,approved,{decision:'verified',enrollmentAttested:true,reason:'Synthetic external enrollment check completed'})).status,200);assert.equal((await(await c.request('/auth/me')).json()).verification.status,'verified');assert.equal((await c.request('/api/test/verified')).status,200);assert.equal((await db.query('SELECT email_verified_at FROM users WHERE id=$1',[target])).rows[0].email_verified_at,null);
    assert.equal((await submit((await state(c)).verification.version,c)).status,409);
  });
  await t.test('review and final attempt history cannot be overwritten/deleted/truncated',async()=>{
    for(const sql of ["UPDATE student_verification_reviews SET reason='changed reason'",'DELETE FROM student_verification_reviews','TRUNCATE student_verification_reviews',"UPDATE student_verification_attempts SET status='pending' WHERE id=$1",'DELETE FROM student_verification_attempts','TRUNCATE student_verification_attempts'])await assert.rejects(db.query(sql,sql.includes('$1')?[first.id]:[]));
  });
  await t.test('disabled student and disabled/demoted admin denied with current sessions',async()=>{
    await db.query("UPDATE users SET account_status='disabled' WHERE id=$1",[studentId]);assert.equal((await s.request(own)).status,401);assert.equal((await submit()).status,401);await db.query("UPDATE users SET account_status='active' WHERE id=$1",[studentId]);
    for(const [sql,status]of [["UPDATE users SET account_status='disabled' WHERE id=$1",401],["UPDATE users SET role='restaurant-staff' WHERE id=$1",403]]){await db.query(sql,[admin.userId]);assert.equal((await a.request(root)).status,status);assert.equal((await decide(second.id)).status,status);await db.query("UPDATE users SET role='admin',account_status='active' WHERE id=$1",[admin.userId]);await a.login('reviewer@example.test');}
  });
  await t.test('self-review defense precedes writes even under a stale synthetic identity; schema prevents admin student enrollment',async()=>{
    await assert.rejects(db.query("INSERT INTO student_profiles(user_id,campus_id) VALUES ($1,'aau-4k')",[admin.userId]),e=>e.code==='23503');
    const fakeAuth={loadSession(req,_res,next){req.auth={session:{user_id:studentId,csrf_token:'x'.repeat(43)},identity:{role:'admin',accountStatus:'active'}};next();}};
    const fake=createApp({verification:createVerificationRouter({pool,auth:fakeAuth,config:authConfig}),checkReadiness:async()=>true}).listen(0,'127.0.0.1');await once(fake,'listening');
    try{const response=await fetch(`http://127.0.0.1:${fake.address().port}${root}/${second.id}/review`,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-CSRF-Token':'x'.repeat(43)},body:JSON.stringify({version:1,decision:'rejected',reason:'Synthetic self review prohibited',enrollmentAttested:false})});assert.equal(response.status,403);assert.equal((await response.json()).error.code,'SELF_REVIEW');}finally{await new Promise(resolve=>fake.close(resolve));}
  });
  await t.test('actual backend restart preserves attempts, reviews and existing session',async()=>{
    await s.login('review.student@example.test');const expected=await state(),port=await freePort(),child=spawn(process.execPath,['src/server.js'],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,NODE_ENV:'test',HOST:'127.0.0.1',PORT:String(port),DATABASE_URL:process.env.KILOEATS_TEST_DATABASE_URL,TRUSTED_ORIGINS:origin,SESSION_COOKIE_SECURE:'false',STUDENT_MANUAL_REVIEW_POLICY:'disabled'}});
    try{await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw new Error('Server startup failed');}),new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Startup timeout')),5000);timer.unref();})]);const response=await fetch(`http://127.0.0.1:${port}${own}`,{headers:{Cookie:s.cookie(),Origin:origin,Connection:'close'}});assert.equal(response.status,200);assert.deepEqual(await response.json(),expected);}finally{if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited;}}
  });
});
