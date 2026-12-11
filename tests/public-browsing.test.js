import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicBrowsingService, parsePublicCampuses, parsePublicMenu, PublicCatalogError } from '../src/utils/publicBrowsing.js';
import { BACKEND_CART_STORAGE_KEY, createBackendCartState, restoreBackendCart, reconcileBackendCart } from '../src/utils/backendCart.js';
import { CART_STORAGE_KEY, cartTotals } from '../src/utils/cart.js';
import { checkoutCartKey, createCheckoutClient } from '../src/utils/checkout.js';
import { createDemoCheckoutService } from './fixtures/checkout-service.js';
import { normalizeIdentity } from '../src/utils/identity.js';

const a='19000000-0000-4000-8000-000000000001', b='19000000-0000-4000-8000-000000000002', itemId='19000000-0000-4000-8000-000000000003';
const campus='aau-4k';
const restaurant=(id=a)=>({id,name:'Synthetic Kitchen',location:'Synthetic campus gate',openingHours:'Hours by arrangement',cuisineType:'Ethiopian',campusIds:['aau-4k','aau-5k']});
const food=()=>({id:itemId,name:'Shiro',description:'Synthetic chickpea stew',priceMinor:18029,image:'',isAvailable:true});
const envelope=(id=a,campusId=campus)=>({campusId,restaurant:restaurant(id),items:[food()]});
const menu=(id=a,campusId=campus)=>parsePublicMenu(envelope(id,campusId),id,campusId);
const selection=(restaurantId=a,campusId=campus)=>({restaurantId,campusId,itemId});
const saved=(extra={})=>({source:'backend',schemaVersion:2,restaurantId:a,restaurantName:'Saved Kitchen',campusId:campus,items:[{itemId,name:'Saved Shiro',quantity:2,unitPriceMinor:18029}],...extra});
const storage=(entries={})=>{const values=new Map(Object.entries(entries));return{values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};};
const state=(service={getRestaurantMenu:async(id,campusId)=>menu(id,campusId)},entries={})=>{const store=storage(entries);return{store,cart:createBackendCartState(service,()=>store)};};

test('public client uses read-only same-origin paths, no credentials and strict campus/restaurant/menu representations',async()=>{
  const calls=[];const service=createPublicBrowsingService({fetcher:async(url,options)=>{calls.push(url);assert.equal(options.method,'GET');assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');
    if(url.endsWith('campuses'))return Response.json({campuses:[{id:campus,name:'AAU 4K'}]});if(url.includes('/menu?'))return Response.json(envelope());return Response.json({campusId:campus,restaurants:[restaurant()]});}});
  await service.listCampuses();assert.equal((await service.listRestaurants(campus))[0].id,a);assert.equal((await service.getRestaurantMenu(a,campus)).items[0].priceMinor,18029);
  assert.deepEqual(calls,['/api/public/campuses',`/api/public/restaurants?campus=${campus}`,`/api/public/restaurants/${a}/menu?campus=${campus}`]);
});
test('public parsing rejects unexpected shapes, duplicate IDs, wrong campuses, invalid prices and image references',()=>{
  for(const data of [null,{}, {campuses:null},{campuses:[{id:'unknown',name:'Unknown'}]},{campuses:[{id:campus,name:'AAU 4K'},{id:campus,name:'Duplicate'}]}])assert.throws(()=>parsePublicCampuses(data));
  for(const data of [{}, {...envelope(),campusId:'aau-5k'}, {...envelope(),restaurant:restaurant(b)}, {...envelope(),items:[food(),food()]},
    ...[{priceMinor:'18029'},{priceMinor:-1},{priceMinor:0.5},{isAvailable:'false'},{image:'javascript:alert(1)'}].map(patch=>({...envelope(),items:[{...food(),...patch}]}))])assert.throws(()=>parsePublicMenu(data,a,campus));
});
test('genuine empty catalog data is separate from HTTP, network, malformed JSON and unavailable failures',async()=>{
  assert.deepEqual(await createPublicBrowsingService({fetcher:async()=>Response.json({campusId:campus,restaurants:[]})}).listRestaurants(campus),[]);
  for(const [fetcher,code]of [[async()=>{throw new Error('private transport');},'NETWORK_ERROR'],[async()=>Response.json({}, {status:503}),'HTTP_ERROR'],[async()=>new Response('{',{headers:{'Content-Type':'application/json'}}),'MALFORMED_RESPONSE'],[async()=>new Response('<html>'),'MALFORMED_RESPONSE']])await assert.rejects(()=>createPublicBrowsingService({fetcher}).listRestaurants(campus),error=>error.code===code);
});
test('invalid/missing campus and invalid restaurant paths never invent sample menus or contact external URLs',async()=>{
  let calls=0;const service=createPublicBrowsingService({fetcher:async()=>{calls++;throw new Error('Must not request');}});
  await assert.rejects(()=>service.listRestaurants('unknown'));await assert.rejects(()=>service.getRestaurantMenu('https://outside.invalid',campus));assert.equal((await service.getRestaurantMenu(a,'')).state,'choose-campus');assert.equal((await service.getRestaurantMenu(a,'bad')).state,'invalid-campus');assert.equal(calls,0);
});
test('interrupted body downloads remain network failures and read timeouts remain cancellable',async()=>{
  await assert.rejects(()=>createPublicBrowsingService({fetcher:async()=>({ok:true,status:200,headers:new Headers({'Content-Type':'application/json'}),json:async()=>{throw new TypeError('Synthetic interrupted download');}})}).listRestaurants(campus),error=>error.code==='NETWORK_ERROR');
  const service=createPublicBrowsingService({timeoutMs:5,fetcher:async(_url,{signal})=>({ok:true,status:200,headers:new Headers({'Content-Type':'application/json'}),json:()=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new TypeError('Synthetic aborted body')),{once:true}))})});
  await assert.rejects(()=>service.listRestaurants(campus),error=>error.code==='ABORTED');
});
test('saved backend cart schema/source is explicit and does not reinterpret legacy demo or foreign IDs',()=>{
  assert.deepEqual(restoreBackendCart(JSON.stringify(saved())),saved());
  for(const value of [null,{...saved(),schemaVersion:1},{...saved(),source:'demo'},{...saved(),restaurantId:'demo-acacia-kitchen'},{...saved(),items:[{...saved().items[0],itemId:'acacia-shiro'}]}, {...saved(),items:[saved().items[0],saved().items[0]]}])assert.throws(()=>restoreBackendCart(JSON.stringify(value)));
  assert.throws(()=>restoreBackendCart('{'));assert.equal(restoreBackendCart(null),null);
});
test('malformed saved prices/quantities are rejected before totals or UI presentation',()=>{
  for(const patch of [{quantity:0},{quantity:1.5},{quantity:'2'},{unitPriceMinor:-1},{unitPriceMinor:1.5},{quantity:Number.MAX_SAFE_INTEGER}])assert.throws(()=>restoreBackendCart(JSON.stringify({...saved(),items:[{...saved().items[0],...patch}]})));
});
test('old demo cart remains saved separately until an explicit confirmed discard',async()=>{
  const legacy=JSON.stringify({version:1,restaurantId:'demo-acacia-kitchen',items:[]});const {cart,store}=state(undefined,{[CART_STORAGE_KEY]:legacy});
  assert.equal(cart.getSnapshot().cart,null);assert.equal(cart.getSnapshot().legacyPresent,true);await cart.add(selection());assert.equal(store.getItem(CART_STORAGE_KEY),legacy);
  const current=store.getItem(BACKEND_CART_STORAGE_KEY);cart.requestLegacyClear();cart.cancel();assert.equal(store.getItem(CART_STORAGE_KEY),legacy);cart.requestLegacyClear();cart.confirm();assert.equal(store.getItem(CART_STORAGE_KEY),null);assert.equal(store.getItem(BACKEND_CART_STORAGE_KEY),current);
});
test('restore is initially unvalidated; successful recheck uses current prices/names/images and exact totals',async()=>{
  const {cart,store}=state(undefined,{[BACKEND_CART_STORAGE_KEY]:JSON.stringify(saved({items:[{...saved().items[0],unitPriceMinor:10000}]}))});
  assert.equal(cart.getSnapshot().validated,false);await cart.recheck();assert.equal(cart.getSnapshot().validated,true);assert.equal(cart.getSnapshot().cart.items[0].unitPriceMinor,18029);assert.equal(cartTotals(cart.getSnapshot().cart).subtotalMinor,36058);
  assert.match(cart.getSnapshot().notices[0],/100.00 ETB to 180.29 ETB/);assert.equal(JSON.parse(store.getItem(BACKEND_CART_STORAGE_KEY)).source,'backend');assert.ok(!store.getItem(BACKEND_CART_STORAGE_KEY).includes('image'));
});
test('unavailable, archived/missing and repriced items reconcile from the current menu without stale totals',()=>{
  const unavailable=menu();unavailable.items[0].available=false;assert.equal(reconcileBackendCart(saved(),unavailable).cart,null);
  const archived=menu();archived.items=[];assert.match(reconcileBackendCart(saved(),archived).notices[0],/archived/);
  const changed=menu();changed.items[0].priceMinor=0;assert.equal(cartTotals(reconcileBackendCart(saved(),changed).cart).subtotalMinor,0);
});
test('approval/coverage/campus removal clears items only on confirmed domain responses',async()=>{
  for(const code of ['RESTAURANT_NOT_FOUND','CAMPUS_NOT_SERVED','CAMPUS_NOT_FOUND']){
    const {cart,store}=state({getRestaurantMenu:async()=>{throw new PublicCatalogError(code,code==='CAMPUS_NOT_SERVED'?409:404);}},{[BACKEND_CART_STORAGE_KEY]:JSON.stringify(saved())});await cart.recheck();assert.equal(cart.getSnapshot().cart,null);assert.equal(store.getItem(BACKEND_CART_STORAGE_KEY),null);assert.ok(cart.getSnapshot().notices.length);
  }
});
test('temporary network/HTTP/malformed failures preserve stored contents and mark them unvalidated, then permit read-only recovery',async()=>{
  for(const code of ['NETWORK_ERROR','HTTP_ERROR','MALFORMED_RESPONSE']){
    let fail=true;const raw=JSON.stringify(saved()),{cart,store}=state({getRestaurantMenu:async()=>{if(fail)throw new PublicCatalogError(code,503);return menu();}},{[BACKEND_CART_STORAGE_KEY]:raw});
    await cart.recheck();assert.equal(cart.getSnapshot().validated,false);assert.equal(cart.getSnapshot().phase,'error');assert.equal(cart.getSnapshot().cart.items.length,1);assert.equal(store.getItem(BACKEND_CART_STORAGE_KEY),raw);
    fail=false;await cart.recheck();assert.equal(cart.getSnapshot().validated,true);
  }
});
test('storage read failures never overwrite unreadable storage; write failures retain an in-memory cart',async()=>{
  let writes=0;const cart=createBackendCartState({getRestaurantMenu:async()=>menu()},()=>({getItem(){throw new Error('blocked');},setItem(){writes++;},removeItem(){writes++;}}));await cart.add(selection());assert.equal(writes,0);assert.ok(cart.getSnapshot().cart);assert.ok(cart.getSnapshot().storageWarning);
  const other=createBackendCartState({getRestaurantMenu:async()=>menu()},()=>({getItem(){return null;},setItem(){throw new Error('quota');}}));await other.add(selection());assert.ok(other.getSnapshot().cart);assert.match(other.getSnapshot().storageWarning,/could not be saved/);
});
test('same-source restaurant/campus replacement requires confirmation; cancel preserves original, confirm rechecks before replacing',async()=>{
  let reads=0;const {cart}=state({getRestaurantMenu:async(id,campusId)=>{reads++;return menu(id,campusId);}});await cart.add(selection());const original=cart.getSnapshot().cart;
  await cart.add(selection(b));assert.equal(cart.getSnapshot().pending.kind,'replace');cart.cancel();assert.deepEqual(cart.getSnapshot().cart,original);
  await cart.add(selection(a,'aau-5k'));assert.equal(cart.getSnapshot().pending.kind,'replace');await cart.confirm();assert.equal(cart.getSnapshot().cart.campusId,'aau-5k');assert.equal(reads,4);
});
test('failed replacement recheck or unavailable selection preserves the original cart and pending recovery',async()=>{
  let fail=false;const {cart}=state({getRestaurantMenu:async(id,campusId)=>{if(fail)throw new PublicCatalogError('NETWORK_ERROR');return menu(id,campusId);}});await cart.add(selection());const original=cart.getSnapshot().cart;
  await cart.add(selection(b));fail=true;await cart.confirm();assert.deepEqual(cart.getSnapshot().cart,original);assert.ok(cart.getSnapshot().pending);cart.cancel();
  const unavailable=menu();unavailable.items[0].available=false;const blocked=state({getRestaurantMenu:async()=>unavailable}).cart;await blocked.add(selection());assert.equal(blocked.getSnapshot().cart,null);assert.match(blocked.getSnapshot().error,/unavailable/);
});
test('quantity validation, removal and clear use integer totals without changing the cart data source',async()=>{
  const {cart}=state();await cart.add(selection());cart.setQuantity(itemId,3);assert.equal(cartTotals(cart.getSnapshot().cart).subtotalMinor,54087);cart.setQuantity(itemId,'0.5');assert.equal(cart.getSnapshot().cart.items[0].quantity,3);
  cart.requestClear();cart.cancel();assert.ok(cart.getSnapshot().cart);cart.remove(itemId);assert.equal(cart.getSnapshot().cart,null);await cart.add(selection());cart.requestClear();cart.confirm();assert.equal(cart.getSnapshot().cart,null);
});
test('duplicate asynchronous adds are ignored and late responses after disposal cannot change stored contents',async()=>{
  let release,reads=0;const {cart,store}=state({getRestaurantMenu:async()=>{reads++;return new Promise(resolve=>{release=()=>resolve(menu());});}});
  const first=cart.add(selection());await cart.add(selection());assert.equal(reads,1);cart.dispose();release();await first;assert.equal(cart.getSnapshot().cart,null);assert.equal(store.getItem(BACKEND_CART_STORAGE_KEY),null);
});
test('backend catalog carts are refused by demo checkout clients and synthetic quote/order services',async()=>{
  const identity=normalizeIdentity({role:'student',user:{id:'synthetic-student',campusId:campus},verification:{status:'verified'}}),service=createDemoCheckoutService();
  assert.throws(()=>checkoutCartKey(saved()));await assert.rejects(()=>createCheckoutClient(service).listDropoffs(identity,saved()));
  await assert.rejects(()=>service.quote({identity,cart:saved(),dropoffId:'synthetic-aau-4k-a'}));assert.throws(()=>service.submit({identity,cart:saved(),operationId:'synthetic-only'}));assert.equal(service.orders.length,0);assert.equal(service.requests.length,0);
});
