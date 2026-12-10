import test from 'node:test';
import assert from 'node:assert/strict';
import { createRestaurantMenuClient, parseBackendMenuItem, RestaurantMenuError } from '../src/utils/restaurantMenuClient.js';
import { createRestaurantMenuState, menuOwnerKey } from '../src/utils/restaurantMenuState.js';
import { menuDraft, menuDraftFields, validateMenuDraft, formatMenuETB } from '../shared/restaurantMenu.js';
import { operationalServiceReady } from '../src/utils/serviceReadiness.js';
const a='18000000-0000-4000-8000-000000000001', b='18000000-0000-4000-8000-000000000002', id='18000000-0000-4000-8000-000000000003', key='18000000-0000-4000-8000-000000000004';
const fields={name:'Shiro',description:'Synthetic chickpea stew',priceMinor:18029,image:'',isAvailable:true};
const item=(restaurantId=a,version=1)=>({id,restaurantId,version,archived:false,...fields});
const membership=(restaurantId=a)=>({restaurantId,restaurantName:'Synthetic Kitchen',status:'approved',restaurantStatus:'approved'});
const staff=(memberships=[membership()],userId=a)=>({status:'ready',role:'restaurant-staff',user:{id:userId},memberships});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const response=(value,status=200)=>Response.json(value,{status});
const init=async(client,actor=staff())=>{const state=createRestaurantMenuState(client,{newKey:()=>key});state.enter();state.identify(actor);await tick();return {state,owner:menuOwnerKey(actor)};};

test('menu draft conversions preserve minor units, availability and exact ETB formatting',()=>{
  assert.equal(menuDraft(item()).price,'180.29');assert.deepEqual(menuDraftFields(menuDraft(item())),fields);assert.equal(formatMenuETB(29),'0.29 ETB');
  for(const price of ['-1','1.001','1e2','21474836.48',''])assert.ok(validateMenuDraft({...menuDraft(item()),price}).price);
});
test('new item parsing rejects legacy, wrong ownership, malformed money/state/version and unsafe images',()=>{
  assert.deepEqual(parseBackendMenuItem({item:item()},a),item());
  for(const data of [null,[],{}, {menu:[item()]}, {item:item(b)},... [{id:'missing'},{priceMinor:0.1},{version:'1'},{image:'javascript:alert(1)'},{archived:true,isAvailable:true}].map(patch=>({item:{...item(),...patch}}))]) assert.throws(()=>parseBackendMenuItem(data,a));
});
test('menu client uses current CSRF, same-origin paths, stable IDs and integer-only payloads',async()=>{
  const calls=[];const client=createRestaurantMenuClient({fetcher:async(url,options)=>{
    calls.push({url,options});assert.equal(options.credentials,'same-origin');assert.equal(options.redirect,'error');
    if(url==='/auth/csrf')return response({csrfToken:'x'.repeat(43)});
    if(options.method==='GET')return response({items:[item()]});
    assert.equal(options.headers['X-CSRF-Token'],'x'.repeat(43));const body=JSON.parse(options.body);
    if(options.method==='POST'){assert.deepEqual(body,{operationKey:key,...fields});return response({operationKey:key,item:item()},201);}
    assert.deepEqual(body,{version:1,...fields});return response({item:item(a,2)});
  }});
  await client.list(a);await client.create(a,key,fields);await client.save(item(),fields);
  assert.deepEqual(calls.map(c=>c.url),[`/api/restaurants/${a}/menu-items`,'/auth/csrf',`/api/restaurants/${a}/menu-items`,'/auth/csrf',`/api/restaurants/${a}/menu-items/${id}`]);
});
test('malformed lists, duplicate IDs and archived entries cannot appear as a successful active menu',async()=>{
  for(const data of [{}, {items:null}, {items:[item(),item()]},{items:[{...item(),archived:true,isAvailable:false}]}])await assert.rejects(()=>createRestaurantMenuClient({fetcher:async()=>response(data)}).list(a));
  assert.deepEqual(await createRestaurantMenuClient({fetcher:async()=>response({items:[]})}).list(a),[]);
});
test('invalid IDs/fields and failed CSRF bootstrap make no menu mutation',async()=>{
  const calls=[];const client=createRestaurantMenuClient({fetcher:async(url)=>{calls.push(url);return response({csrfToken:'bad'});}});
  await assert.rejects(()=>client.list('https://external.invalid'));await assert.rejects(()=>client.create(a,key,{...fields,priceMinor:-1}));await assert.rejects(()=>client.create(a,key,fields));
  assert.deepEqual(calls,['/auth/csrf']);
});
test('uncertain network/HTTP/malformed mutation responses are never retried',async()=>{
  for(const result of ['network','500','malformed']){
    let writes=0;const client=createRestaurantMenuClient({fetcher:async(url)=>{if(url==='/auth/csrf')return response({csrfToken:'x'.repeat(43)});writes++;if(result==='network')throw new Error('private transport');return result==='500'?response({},500):response({item:item(b)});}});
    await assert.rejects(()=>client.create(a,key,fields),error=>error.uncertain===true);assert.equal(writes,1);
  }
});
test('client duplicate lock includes CSRF bootstrap and clears after confirmed failure',async()=>{
  let release;const client=createRestaurantMenuClient({fetcher:async()=>new Promise(resolve=>{release=()=>resolve(response({},400));})});
  const first=client.create(a,key,fields);await assert.rejects(()=>client.create(a,key,fields),error=>error.code==='BUSY');release();await assert.rejects(()=>first,error=>error.uncertain===false);
});
test('selection is explicit for multiple restaurants, denied roles/idle screens issue zero requests',async()=>{
  const reads=[];const state=createRestaurantMenuState({async list(id){reads.push(id);return[item(id)];}});
  state.identify(staff());await tick();assert.deepEqual(reads,[]);state.enter();await tick();assert.deepEqual(reads,[a]);
  state.identify(staff([membership(a),membership(b)]));assert.equal(state.getSnapshot().selected,'');
  state.select(b,menuOwnerKey(staff([membership(a),membership(b)])));await tick();assert.equal(state.getSnapshot().items[0].restaurantId,b);
  const before=reads.length;for(const role of ['guest','student','admin'])state.identify({status:'ready',role,user:{id:a}});await tick();assert.equal(reads.length,before);assert.equal(state.getSnapshot().items.length,0);
});
test('controller prevents duplicate actions, changes display only after success and retains failed input',async()=>{
  let release,writes=0;const {state,owner}=await init({async list(){return[item()];},async save(){writes++;return new Promise((resolve,reject)=>{release=()=>reject(new RestaurantMenuError('HTTP_ERROR',{status:400}));});}});
  state.open('edit',id,owner);state.edit({...menuDraft(item()),name:'Unsaved synthetic'},owner);const pending=state.save(owner);await state.save(owner);
  assert.equal(writes,1);assert.equal(state.getSnapshot().items[0].name,'Shiro');release();await pending;assert.equal(state.getSnapshot().draft.name,'Unsaved synthetic');assert.equal(state.getSnapshot().blocked,false);
});
test('successful create and archive mutate only the returned stable ID, never a matching name',async()=>{
  const other={...item(),id:b};const {state,owner}=await init({async list(){return[item(),other];},async archive(original){return{...original,archived:true,isAvailable:false,version:2};},async create(){return{...item(),id:key};}});
  state.open('archive',id,owner);await state.save(owner);assert.deepEqual(state.getSnapshot().items.map(i=>i.id),[b]);
  state.open('create',null,owner);state.edit(menuDraft(item()),owner);await state.save(owner);assert.deepEqual(state.getSnapshot().items.map(i=>i.id),[b,key]);
});
test('conflicts retain drafts and block writes until deliberate read/review/rebase',async()=>{
  let writes=0;const {state,owner}=await init({async list(){return[item()];},async save(original,values){writes++;if(writes===1)throw new RestaurantMenuError('MENU_CONFLICT',{status:409});return{...original,...values,version:original.version+1};},async read(){return{...item(a,3),name:'Other writer'};}});
  state.open('edit',id,owner);state.edit({...menuDraft(item()),name:'My draft'},owner);await state.save(owner);await state.save(owner);assert.equal(writes,1);
  await state.review();assert.equal(state.getSnapshot().draft.name,'My draft');state.rebase(owner);assert.equal(state.getSnapshot().base.version,3);await state.save(owner);assert.equal(writes,2);assert.equal(state.getSnapshot().items[0].name,'My draft');
});
test('uncertain creation freezes its operation/payload, survives navigation and resolves by read-only lookup',async()=>{
  let writes=0,reads=0;const {state,owner}=await init({async list(){return[];},async create(){writes++;throw new RestaurantMenuError('NETWORK_ERROR',{uncertain:true});},async reconcile(restaurant,keyValue){reads++;assert.equal(restaurant,a);assert.equal(keyValue,key);return item();}});
  state.open('create',null,owner);state.edit(menuDraft(item()),owner);await state.save(owner);state.edit({...menuDraft(item()),name:'Changed'},owner);state.cancel(owner);state.leave();state.enter();await state.save(owner);
  assert.equal(writes,1);assert.equal(state.getSnapshot().draft.name,'Shiro');assert.equal(state.getSnapshot().operationKey,key);assert.equal(state.getSnapshot().dialog,'create');assert.equal(state.getSnapshot().suspended,true);state.resume(owner);assert.equal(state.getSnapshot().suspended,false);
  await state.review();assert.equal(reads,1);assert.equal(writes,1);state.useCurrent(owner);assert.equal(state.getSnapshot().dialog,null);assert.equal(state.getSnapshot().items[0].id,id);
});
test('a missing operation reconciliation cannot unlock an uncertain creation or automatically retry it',async()=>{
  let writes=0;const {state,owner}=await init({async list(){return[];},async create(){writes++;throw new RestaurantMenuError('NETWORK_ERROR',{uncertain:true});},async reconcile(){throw new RestaurantMenuError('MENU_OPERATION_NOT_FOUND',{status:404});}});
  state.open('create',null,owner);state.edit(menuDraft(item()),owner);await state.save(owner);await state.review();await state.save(owner);state.cancel(owner);
  assert.equal(writes,1);assert.equal(state.getSnapshot().blocked,true);assert.equal(state.getSnapshot().operationKey,key);
});
test('archived current state cannot be rebased for another edit/archive and is adopted only explicitly',async()=>{
  const {state,owner}=await init({async list(){return[item()];},async archive(){throw new RestaurantMenuError('MENU_CONFLICT',{status:409});},async read(){return{...item(a,2),archived:true,isAvailable:false};}});
  state.open('archive',id,owner);await state.save(owner);await state.review();state.rebase(owner);assert.equal(state.getSnapshot().blocked,true);state.useCurrent(owner);assert.deepEqual(state.getSnapshot().items,[]);
});
test('failed list or review preserves loaded data and draft, and access errors request identity revalidation',async()=>{
  let fail=false,rechecks=0;const state=createRestaurantMenuState({async list(){if(fail)throw new RestaurantMenuError('HTTP_ERROR',{status:503});return[item()];},async read(){throw new RestaurantMenuError('ACCESS_DENIED',{status:403});}},{onAccessError:()=>rechecks++});
  const actor=staff(),owner=menuOwnerKey(actor);state.enter();state.identify(actor);await tick();fail=true;await state.reload();assert.equal(state.getSnapshot().items.length,1);
  fail=false;await state.reload();state.open('edit',id,owner);await state.review();assert.equal(state.getSnapshot().draft.name,'Shiro');assert.equal(rechecks,1);
});
test('transient identity checks preserve same-actor drafts; confirmed changes abort and ignore late writes',async()=>{
  let release;const actor=staff();const {state,owner}=await init({async list(){return[item()];},async save(){return new Promise(resolve=>{release=()=>resolve(item(a,2));});}},actor);
  state.open('edit',id,owner);state.edit({...menuDraft(item()),name:'Synthetic draft'},owner);state.identify({status:'loading'});state.identify(staff([membership()]));assert.equal(state.getSnapshot().draft.name,'Synthetic draft');assert.equal(state.getSnapshot().linkedId,id);
  const pending=state.save(owner);state.identify(staff([membership(b)],b));await tick();release();await pending;assert.equal(state.getSnapshot().draft,null);assert.equal(state.getSnapshot().owner,menuOwnerKey(staff([membership(b)],b)));
});
test('selection changes ignore late reads and cannot overwrite another restaurant data',async()=>{
  let release;const actor=staff([membership(a),membership(b)]),owner=menuOwnerKey(actor),state=createRestaurantMenuState({async list(id){if(id===a)return new Promise(resolve=>{release=()=>resolve([item(a)]);});return[item(b)];}});
  state.enter();state.identify(actor);state.select(a,owner);state.select(b,owner);await tick();release();await tick();assert.equal(state.getSnapshot().items[0].restaurantId,b);
});
test('only profile/menu readiness is enabled; orders/reviews/checkout remain unavailable',()=>{
  assert.equal(operationalServiceReady('merchant','menu'),true);assert.equal(operationalServiceReady('merchant','profile'),true);assert.equal(operationalServiceReady('merchant'),false);assert.equal(operationalServiceReady('admin'),false);assert.equal(operationalServiceReady('checkout'),false);
});
