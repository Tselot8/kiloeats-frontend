import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdminRestaurantClient, parseAdminDetail, AdminRestaurantError, validateAccessDraft } from '../src/utils/adminRestaurantClient.js';
import { createAdminRestaurantState, adminOwnerKey } from '../src/utils/adminRestaurantState.js';
import { operationalServiceReady } from '../src/utils/serviceReadiness.js';
import { safeReturnPath } from '../src/utils/identity.js';
const id='20000000-0000-4000-8000-000000000001',actor='20000000-0000-4000-8000-000000000002',staff='20000000-0000-4000-8000-000000000003';
const restaurant=(status='pending',version=1)=>({id,name:'Synthetic Record',location:'',openingHours:'',cuisineType:'',campusIds:[],status,version,createdAt:'2026-01-01T00:00:00Z',selfReviewBlocked:false});
const detail=(status='pending',version=1)=>({restaurant:restaurant(status,version),memberships:[],audit:[],accounts:[{id:staff,name:'Synthetic Staff'}]});
const identity=(userId=actor)=>({status:'ready',role:'admin',user:{id:userId}});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const review={kind:'review',decision:'rejected',userId:'',reason:'Synthetic correction needed'};
const init=async(client,options={})=>{const state=createAdminRestaurantState(client,options);state.enter();state.identify(identity());await tick();state.select(id,actor);await tick();return state;};
const receipt=()=>({...detail('rejected',2),audit:[{id,actorId:actor,actorKind:'admin',targetUserId:null,action:'restaurant-rejected',reason:review.reason,previousStatus:'pending',status:'rejected',version:2,at:'2026-01-01T01:00:00Z'}]});
test('safe login returns preserve known admin sections without retaining privilege or redirect parameters',()=>{
  assert.equal(safeReturnPath('/admin?section=restaurants&role=admin&returnTo=//outside.invalid#private'),'/admin?section=restaurants');
  assert.equal(safeReturnPath('/admin?section=students'),'/admin?section=students');assert.equal(safeReturnPath('/admin?section=unsupported'),'/admin');
});
test('admin parser validates restaurant/target/actor/version shapes and strips private unexpected fields',()=>{
  assert.equal(parseAdminDetail({...receipt(),password:'never-forward'},id).password,undefined);
  for(const data of [null,{}, {...receipt(),restaurant:restaurant('unknown')},{...receipt(),memberships:null},{...receipt(),restaurant:{...restaurant(),id:staff}},{...receipt(),audit:[{...receipt().audit[0],actorId:null}]}])assert.throws(()=>parseAdminDetail(data,id));
});
test('review/assignment/revocation drafts require an explicit action/account and useful reasons',()=>{
  assert.deepEqual(validateAccessDraft(review),{});assert.ok(validateAccessDraft({...review,reason:'short'}).reason);assert.ok(validateAccessDraft({...review,decision:''}).decision);
  assert.ok(validateAccessDraft({kind:'assign',userId:'',reason:''}).userId);assert.ok(validateAccessDraft({kind:'revoke',userId:staff,reason:''}).reason);assert.ok(validateAccessDraft({...review,reason:'x'.repeat(1001)}).reason);
});
test('client uses dedicated same-origin admin paths, fresh CSRF and flat explicit versioned commands',async()=>{
  const calls=[];const client=createAdminRestaurantClient({fetcher:async(url,options)=>{
    calls.push({url,options});assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');
    if(url==='/auth/csrf')return Response.json({csrfToken:'x'.repeat(43)});
    if(options.method==='POST'){assert.equal(url,`/api/admin/restaurants/${id}/review`);assert.equal(options.headers['X-CSRF-Token'],'x'.repeat(43));assert.deepEqual(JSON.parse(options.body),{version:1,decision:'rejected',reason:review.reason});return Response.json(receipt());}
    if(url.endsWith('staff-accounts'))return Response.json({accounts:detail().accounts});if(url.endsWith('/restaurants'))return Response.json({restaurants:[restaurant()]});return Response.json(detail());
  }});
  await client.list();await client.read(id);const result=await client.save(detail(),review,actor);assert.equal(result.restaurant.status,'rejected');assert.ok(calls.every(call=>call.url.startsWith('/api/admin/')||call.url==='/auth/csrf'));
});
test('bad IDs/validation/CSRF never produce admin writes; malformed receipts and lost responses remain uncertain',async()=>{
  let writes=0;const invalid=createAdminRestaurantClient({fetcher:async(_url,{method})=>{if(method==='POST')writes++;return Response.json({csrfToken:'bad'});}});
  await assert.rejects(()=>invalid.read('https://external.invalid'));await assert.rejects(()=>invalid.save(detail(),{...review,reason:''},actor));await assert.rejects(()=>invalid.save(detail(),review,actor));assert.equal(writes,0);
  for(const mode of ['network','malformed','500']){
    let sent=0;const client=createAdminRestaurantClient({fetcher:async(url)=>{if(url==='/auth/csrf')return Response.json({csrfToken:'x'.repeat(43)});sent++;if(mode==='network')throw new Error('private');return Response.json(mode==='malformed'?{}:{error:{code:'INTERNAL_ERROR'}},{status:mode==='500'?500:200});}});
    await assert.rejects(()=>client.save(detail(),review,actor),error=>error.uncertain===true);assert.equal(sent,1);
  }
});
test('client duplicate guard covers the CSRF bootstrap and does not repeat a rejected mutation',async()=>{
  let release;const client=createAdminRestaurantClient({fetcher:async()=>new Promise(resolve=>{release=()=>resolve(Response.json({},{status:403}));})});const pending=client.save(detail(),review,actor);await assert.rejects(()=>client.save(detail(),review,actor),error=>error.code==='BUSY');release();await assert.rejects(()=>pending,error=>error.uncertain===false);
});
test('loading/unknown/guest/student/staff identities make no admin requests',async()=>{
  let calls=0;const state=createAdminRestaurantState({list:async()=>{calls++;return[];}});state.enter();for(const value of [{status:'loading'},{status:'unavailable'},{status:'ready',role:'admin'},...['guest','student','restaurant-staff'].map(role=>({status:'ready',role,user:{id:actor}}))])state.identify(value);await tick();assert.equal(calls,0);assert.equal(adminOwnerKey({status:'unavailable'}),null);
});
test('student review section/inactive controller does not read until restaurant access is explicitly entered',async()=>{
  let calls=0;const state=createAdminRestaurantState({list:async()=>{calls++;return[];}});state.identify(identity());await tick();assert.equal(calls,0);state.enter();await tick();assert.equal(calls,1);
});
test('save failures retain reason/decision and duplicate submissions cannot change displayed state early',async()=>{
  let release,calls=0;const state=await init({list:async()=>[restaurant()],read:async()=>detail(),save:async()=>{calls++;return new Promise((_,reject)=>{release=()=>reject(new AdminRestaurantError('INVALID_ACCESS_COMMAND',{status:400}));});}});
  state.open('review',actor);state.edit(review,actor);const pending=state.save(actor);await state.save(actor);assert.equal(calls,1);assert.equal(state.getSnapshot().detail.restaurant.status,'pending');release();await pending;assert.equal(state.getSnapshot().draft.reason,review.reason);assert.equal(state.getSnapshot().blocked,false);
});
test('conflicts retain input, require read-only review and never reopen a terminal decision',async()=>{
  let writes=0,readNumber=0;const state=await init({list:async()=>[restaurant()],read:async()=>++readNumber===1?detail():receipt(),save:async()=>{writes++;throw new AdminRestaurantError('ACCESS_CONFLICT',{status:409});}});
  state.open('review',actor);state.edit(review,actor);await state.save(actor);await state.save(actor);assert.equal(writes,1);await state.review();assert.equal(state.getSnapshot().draft.reason,review.reason);assert.equal(state.canRebase(),false);state.rebase(actor);assert.equal(state.getSnapshot().blocked,true);state.useCurrent(actor);assert.equal(state.getSnapshot().detail.restaurant.status,'rejected');assert.equal(state.getSnapshot().draft,null);
});
test('uncertain outcomes retain suspended drafts and permit only deliberate read-only reconciliation',async()=>{
  let writes=0,reads=0;const state=await init({list:async()=>[restaurant()],read:async()=>++reads===1?detail():receipt(),save:async()=>{writes++;throw new AdminRestaurantError('NETWORK_ERROR',{uncertain:true});}});
  state.open('review',actor);state.edit(review,actor);await state.save(actor);state.cancel(actor);assert.equal(state.getSnapshot().suspended,true);assert.equal(state.getSnapshot().draft.reason,review.reason);state.resume(actor);await state.save(actor);assert.equal(writes,1);await state.review();state.useCurrent(actor);assert.equal(writes,1);assert.match(state.getSnapshot().success,/did not repeat/);
});
test('membership stale-state review can prepare an explicit new version but never automatically sends it',async()=>{
  const approved=detail('approved',2),changed={...approved,memberships:[{userId:staff,name:'Synthetic Staff',accountStatus:'active',status:'rejected',revoked:true,version:2}]};let reads=0,writes=0;
  const state=await init({list:async()=>[approved.restaurant],read:async()=>++reads===1?approved:changed,save:async()=>{writes++;throw new AdminRestaurantError('ACCESS_CONFLICT',{status:409});}});
  state.open('assign',actor);state.edit({userId:staff,reason:''},actor);await state.save(actor);await state.review();assert.equal(state.canRebase(),true);state.rebase(actor);assert.equal(state.getSnapshot().base.memberships[0].version,2);assert.equal(writes,1);assert.equal(state.getSnapshot().blocked,false);
});
test('self-related records cannot open review/assignment and read errors keep previous data',async()=>{
  let fail=false;const related={...detail(),restaurant:{...restaurant(),selfReviewBlocked:true}};const state=await init({list:async()=>{if(fail)throw new Error('offline');return[related.restaurant];},read:async()=>related});state.open('review',actor);assert.equal(state.getSnapshot().draft,null);fail=true;await state.reload();assert.equal(state.getSnapshot().restaurants.length,1);assert.ok(state.getSnapshot().error);
});
test('a list refresh that observes a changed decision marks loaded details stale and blocks further actions',async()=>{
  let changed=false;const state=await init({list:async()=>[changed?restaurant('approved',2):restaurant()],read:async()=>detail()});changed=true;await state.reload();assert.equal(state.getSnapshot().detailPhase,'stale');assert.equal(state.getSnapshot().detail.restaurant.status,'pending');state.open('review',actor);assert.equal(state.getSnapshot().draft,null);
});
test('transient same-actor identity checks retain drafts; confirmed actor changes ignore late results',async()=>{
  let release;const state=await init({list:async()=>[restaurant()],read:async()=>detail(),save:async()=>new Promise(resolve=>{release=()=>resolve(receipt());})});state.open('review',actor);state.edit(review,actor);state.identify({status:'loading'});state.identify(identity());assert.equal(state.getSnapshot().draft.reason,review.reason);
  const pending=state.save(actor);state.identify(identity(staff));release();await pending;assert.equal(state.getSnapshot().draft,null);assert.equal(state.getSnapshot().detail,null);assert.equal(state.getSnapshot().owner,staff);
});
test('only restaurant access gains admin readiness; verification/order/checkout services remain unavailable',()=>{
  assert.equal(operationalServiceReady('admin','restaurant-access'),true);assert.equal(operationalServiceReady('admin'),false);assert.equal(operationalServiceReady('checkout'),false);assert.equal(operationalServiceReady('merchant'),false);
});
