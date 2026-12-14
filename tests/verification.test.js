import test from 'node:test';
import assert from 'node:assert/strict';
import { createVerificationClient,parseVerification,validateVerificationReview,VerificationError } from '../src/utils/verificationClient.js';
import { createVerificationState,verificationOwner } from '../src/utils/verificationState.js';
import { operationalServiceReady } from '../src/utils/serviceReadiness.js';
const id='20000000-0000-4000-8000-000000000001',student='20000000-0000-4000-8000-000000000002',admin='20000000-0000-4000-8000-000000000003';
const policy={mode:'disabled',approvalEnabled:false,evidenceUploadAvailable:false};
const attempt=(status='pending')=>({id,number:1,campusId:'aau-4k',status,version:status==='pending'?1:2,submittedAt:'2026-01-01T00:00:00Z',previousAttemptId:null,review:status==='pending'?null:{decision:status,reason:'Synthetic enrollment review clarification',enrollmentAttested:false,policy:'disabled',at:'2026-01-01T01:00:00Z'}});
const own=(status='not-submitted')=>({verification:{status,version:status==='not-submitted'?1:status==='pending'?2:3,campusId:'aau-4k'},attempts:status==='not-submitted'?[]:[attempt(status)],policy});
const row=(status='pending')=>({...attempt(status),studentId:student,studentName:'Synthetic Student',accountStatus:'active',review:status==='pending'?null:{...attempt(status).review,actorId:admin}});
const detail=(status='pending')=>({request:row(status),history:[row(status)],policy});
const ident=(role='student',id=student)=>({status:'ready',role,user:{id}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const start=async(client,options={})=>{const controller=createVerificationState(client,options);controller.enter();controller.identify(ident(options.admin?'admin':'student',options.admin?admin:student));await tick();if(options.admin){controller.select(id,admin);await tick();}return controller;};
test('verification parser validates history, campus, policy, versions, decisions and ownership shape',()=>{
  for(const data of [own(),own('pending'),own('rejected')])assert.deepEqual(parseVerification(data),data);
  assert.deepEqual(parseVerification(detail(),'detail',id),detail());
  for(const data of [{}, {...own(),verification:{...own().verification,campusId:'unknown'}},{...own(),policy:{...policy,approvalEnabled:true}},{...own('pending'),attempts:[{...attempt(),review:{}}]},{...own('pending'),attempts:[{...attempt(),previousAttemptId:id}]},{...own('pending'),attempts:[attempt(),attempt()]}])assert.throws(()=>parseVerification(data));
  assert.throws(()=>parseVerification({...detail(),history:[{...row(),studentId:admin}]},'detail',id));
});
test('review validation requires useful reason, enabled policy and external enrollment attestation',()=>{
  assert.deepEqual(validateVerificationReview({decision:'rejected',reason:'Synthetic clarification required'},false),{});
  assert.ok(validateVerificationReview({decision:'verified',reason:'Synthetic checked outside app',enrollmentAttested:true},false).decision);
  assert.ok(validateVerificationReview({decision:'verified',reason:'Synthetic checked outside app'},true).enrollmentAttested);
  assert.ok(validateVerificationReview({decision:'rejected',reason:'short'},false).reason);
});
test('client only sends version for student; fresh CSRF, cookies, confirmed receipt; no evidence or student-selected identity',async()=>{
  const calls=[];const client=createVerificationClient({fetcher:async(url,options)=>{calls.push({url,options});return Response.json(url==='/auth/csrf'?{csrfToken:'x'.repeat(43)}:own('pending'));}});
  assert.equal((await client.save(own(),{},student)).verification.status,'pending');assert.deepEqual(JSON.parse(calls[1].options.body),{version:1});assert.equal(calls[1].url,'/api/student/verification/requests');assert.equal(calls[1].options.credentials,'same-origin');assert.equal(calls[1].options.headers['X-CSRF-Token'],'x'.repeat(43));
});
test('client distinguishes network, HTTP and malformed reads; never retries uncertain writes',async()=>{
  for(const [fetcher,code,status]of [[async()=>{throw new Error('offline');},'NETWORK_ERROR',0],[async()=>Response.json({error:{code:'LOGIN_REQUIRED'}},{status:401}),'LOGIN_REQUIRED',401],[async()=>Response.json({}),'MALFORMED_RESPONSE',0]]){
    await assert.rejects(createVerificationClient({fetcher}).read('student'),e=>e.code===code&&e.status===status&&!e.uncertain);
  }
  let writes=0;const client=createVerificationClient({fetcher:async(url)=>{if(url==='/auth/csrf')return Response.json({csrfToken:'x'.repeat(43)});writes++;throw new Error('lost response');}});
  await assert.rejects(client.save(own(),{},student),e=>e.uncertain===true);assert.equal(writes,1);
  const malformed=createVerificationClient({fetcher:async url=>Response.json(url==='/auth/csrf'?{csrfToken:'x'.repeat(43)}:own())});await assert.rejects(malformed.save(own(),{},student),e=>e.uncertain===true);
});
test('approval receipt verifies actor and command; client cannot self-review or approve disabled policy',async()=>{
  const client=createVerificationClient({fetcher:async url=>Response.json(url==='/auth/csrf'?{csrfToken:'x'.repeat(43)}:detail('rejected'))});
  assert.equal((await client.save(detail(),{decision:'rejected',reason:row('rejected').review.reason},admin)).request.status,'rejected');
  await assert.rejects(client.save(detail(),{decision:'rejected',reason:'Synthetic rejection reason'},student));
  await assert.rejects(client.save(detail(),{decision:'verified',reason:'Synthetic external enrollment check',enrollmentAttested:true},admin));
});
test('controller blocks duplicates and refresh-overwrites; confirmed success deliberately refreshes identity',async()=>{
  let finish,writes=0,refreshes=0;const controller=await start({read:async()=>own(),save:()=>{writes++;return new Promise(resolve=>{finish=resolve;});}},{onStudentUpdate:()=>{refreshes++;}});
  controller.open(student);const pending=controller.save(student);await controller.save(student);await controller.reload();assert.equal(writes,1);assert.equal(controller.getSnapshot().saving,true);finish(own('pending'));await pending;assert.equal(controller.getSnapshot().data.verification.status,'pending');assert.equal(controller.getSnapshot().draft,null);assert.equal(refreshes,2);
});
test('confirmed failure retains draft; uncertain write blocks repeats, can suspend and reconcile read-only',async()=>{
  let writes=0,reads=0;const controller=await start({read:async()=>{reads++;return own();},save:async()=>{writes++;throw new VerificationError('NETWORK_ERROR',{uncertain:true});}});
  controller.open(student);await controller.save(student);assert.equal(controller.getSnapshot().blocked,true);await controller.save(student);assert.equal(writes,1);controller.cancel(student);assert.equal(controller.getSnapshot().suspended,true);controller.resume(student);await controller.review();assert.equal(reads,2);assert.equal(writes,1);controller.useCurrent(student);assert.equal(controller.getSnapshot().draft,null);
});
test('admin conflicts preserve reason/attestation until deliberate read-only adoption; refresh failures preserve records',async()=>{
  let fail=false;const controller=await start({read:async mode=>{if(fail)throw new Error('offline');return mode==='list'?{requests:[row()],policy}:detail();},save:async()=>{throw new VerificationError('VERIFICATION_CONFLICT',{status:409});}},{admin:true});
  controller.open(admin);controller.edit({decision:'rejected',reason:'Synthetic retained review reason'},admin);await controller.save(admin);assert.equal(controller.getSnapshot().draft.reason,'Synthetic retained review reason');assert.equal(controller.getSnapshot().blocked,true);await controller.review();assert.ok(controller.getSnapshot().review);controller.useCurrent(admin);fail=true;await controller.reload();assert.equal(controller.getSnapshot().data.requests.length,1);assert.equal(controller.getSnapshot().phase,'error');
});
test('identity changes discard sensitive drafts and ignore delayed old-actor responses',async()=>{
  let finish;const controller=await start({read:async()=>own(),save:()=>new Promise(resolve=>{finish=resolve;})});controller.open(student);const pending=controller.save(student);controller.identify(ident('student',admin));await tick();finish(own('pending'));await pending;assert.equal(controller.getSnapshot().owner,admin);assert.equal(controller.getSnapshot().draft,null);assert.equal(controller.getSnapshot().data.verification.status,'not-submitted');
  controller.identify(ident('guest'));assert.equal(controller.getSnapshot().data,null);assert.equal(verificationOwner({status:'loading'}),null);
});
test('admin uncertain outcome keeps review input across same-actor identity rechecks and never retries a decision',async()=>{
  let writes=0;const controller=await start({read:async mode=>mode==='list'?{requests:[row()],policy}:detail(),save:async()=>{writes++;throw new VerificationError('NETWORK_ERROR',{uncertain:true});}},{admin:true});
  controller.open(admin);controller.edit({decision:'rejected',reason:'Synthetic non-sensitive review reason'},admin);await controller.save(admin);controller.identify({status:'loading'});controller.identify(ident('admin',admin));
  assert.equal(controller.getSnapshot().draft.reason,'Synthetic non-sensitive review reason');controller.cancel(admin);controller.resume(admin);await controller.review();assert.equal(writes,1);assert.equal(controller.getSnapshot().draft.reason,'Synthetic non-sensitive review reason');controller.useCurrent(admin);assert.equal(controller.getSnapshot().draft,null);
});
test('only explicit verification readiness is enabled; live orders and checkout stay unavailable',()=>{
  assert.equal(operationalServiceReady('admin','student-verification'),true);assert.equal(operationalServiceReady('checkout'),false);assert.equal(operationalServiceReady('student','student-orders'),false);
});
