import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeliveryQuoteClient,deliveryCartBinding,parseDeliveryQuote,DeliveryQuoteError,deliveryQuoteValid } from '../src/utils/deliveryQuotes.js';
import { createDeliveryQuoteState } from '../src/utils/deliveryQuoteState.js';
import { operationalServiceReady } from '../src/utils/serviceReadiness.js';
const restaurant='30000000-0000-4000-8000-000000000001',student='30000000-0000-4000-8000-000000000002',item='30000000-0000-4000-8000-000000000003',dropoff='30000000-0000-4000-8000-000000000004',id='30000000-0000-4000-8000-000000000005';
const cart=()=>({source:'backend',schemaVersion:2,restaurantId:restaurant,restaurantName:'Synthetic Kitchen',campusId:'aau-4k',items:[{itemId:item,name:'Synthetic Shiro',unitPriceMinor:12345,quantity:2}]});
const identity=(userId=student)=>({status:'ready',role:'student',user:{id:userId},verification:{status:'verified'}});
const destination=()=>({id:dropoff,name:'Synthetic drop-off',campusId:'aau-4k',version:1,configurationVersion:1});
const quote=(patch={})=>({source:'backend',schemaVersion:1,id,studentId:student,restaurantId:restaurant,restaurantName:'Synthetic Kitchen',campusId:'aau-4k',dropoff:{id:dropoff,name:'Synthetic drop-off',version:1},configurationVersion:1,
  items:[{itemId:item,name:'Synthetic Shiro',quantity:2,unitPriceMinor:12345,version:1}],subtotalMinor:24690,deliveryFeeMinor:9999,totalMinor:34689,currency:'ETB',paymentMethod:'cash-on-delivery',createdAt:new Date(1000000).toISOString(),expiresAt:new Date(Date.now()+600000).toISOString(),status:'valid',invalidReasons:[],...patch});
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
const init=async(client)=>{const state=createDeliveryQuoteState(client);state.sync(cart(),identity(),true);await tick();state.select(dropoff);return state;};
test('backend quotes cannot use demo IDs/source, invalid quantities, unsafe amounts or duplicate lines',()=>{
  assert.ok(deliveryCartBinding(cart(),student));for(const value of [{...cart(),source:'demo'},{...cart(),schemaVersion:1},{...cart(),items:[]},{...cart(),items:[{...cart().items[0],quantity:0}]},{...cart(),items:[cart().items[0],cart().items[0]]}])assert.throws(()=>deliveryCartBinding(value,student));
});
test('quote parsing binds student, restaurant/campus/destination/items, validates totals, status and expiry shape',()=>{
  const expected={cart:cart(),studentId:student,dropoffId:dropoff};assert.equal(parseDeliveryQuote({quote:quote()},expected).totalMinor,34689);
  for(const patch of [{studentId:id},{restaurantId:id},{campusId:'aau-5k'},{dropoff:{id,name:'Another',version:1}},{items:[]},{totalMinor:0},{deliveryFeeMinor:10000},{source:'demo'},{expiresAt:'invalid'},{status:'valid',invalidReasons:['CATALOG_CHANGED']},{items:[{...quote().items[0],quantity:1}]}])assert.throws(()=>parseDeliveryQuote({quote:quote(patch)},expected));
  assert.equal(deliveryQuoteValid(quote({expiresAt:new Date(1000).toISOString()})),false);assert.equal(deliveryQuoteValid(quote({status:'changed',invalidReasons:['DELIVERY_CHANGED']})),false);
});
test('client sends only backend item IDs/quantities with same-origin cookies and current CSRF; never submits personal data/prices',async()=>{
  const calls=[],client=createDeliveryQuoteClient({fetcher:async(url,options)=>{calls.push({url,options});return Response.json(url==='/auth/csrf'?{csrfToken:'x'.repeat(43)}:{quote:quote()});}});
  await client.create(cart(),student,dropoff);const command=JSON.parse(calls[1].options.body);assert.deepEqual(command,{source:'backend',schemaVersion:2,restaurantId:restaurant,campusId:'aau-4k',dropoffId:dropoff,items:[{itemId:item,quantity:2}]});assert.equal(calls[1].options.credentials,'same-origin');assert.equal(calls[1].options.headers['X-CSRF-Token'],'x'.repeat(43));
  const before=calls.length;await assert.rejects(client.create({...cart(),source:'demo'},student,dropoff));assert.equal(calls.length,before);
});
test('network, HTTP and malformed responses stay errors; uncertain quote creation is never automatically repeated',async()=>{
  for(const fetcher of [async()=>{throw new Error('offline');},async()=>Response.json({},{status:503}),async()=>Response.json({})])await assert.rejects(createDeliveryQuoteClient({fetcher}).destinations(cart(),student));
  let writes=0;const client=createDeliveryQuoteClient({fetcher:async url=>{if(url==='/auth/csrf')return Response.json({csrfToken:'x'.repeat(43)});writes++;throw new Error('lost response');}});await assert.rejects(client.create(cart(),student,dropoff),e=>e.uncertain===true);assert.equal(writes,1);
});
test('quote requests prevent duplicate actions, require validated cart and keep the cart after failure',async()=>{
  let finish,writes=0;const state=await init({destinations:async()=>[destination()],create:()=>{writes++;return new Promise(resolve=>{finish=resolve;});}});const first=state.create();await state.create();assert.equal(writes,1);finish(quote());await first;state.review(true);assert.equal(state.getSnapshot().reviewed,true);
  state.sync(cart(),identity(),false);assert.equal(state.getSnapshot().reviewed,false);await state.create();assert.equal(writes,1);assert.deepEqual(state.getSnapshot().cart,cart());
});
test('quantity/price/campus/identity and destination changes invalidate quote and require deliberate renewed review',async()=>{
  const service={destinations:async()=>[destination()],create:async()=>quote()};const state=await init(service);await state.create();state.review(true);state.select('');assert.equal(state.getSnapshot().quote,null);state.select(dropoff);await state.create();
  const changed=cart();changed.items[0].quantity=3;state.sync(changed,identity(),true);await tick();assert.equal(state.getSnapshot().quote,null);assert.equal(state.getSnapshot().reviewed,false);
  state.sync(cart(),identity(id),true);await tick();assert.equal(state.getSnapshot().studentId,id);assert.equal(state.getSnapshot().quote,null);state.sync(cart(),{status:'ready',role:'guest'},false);assert.equal(state.getSnapshot().cart,null);
});
test('server invalidation and read failures preserve earlier quote only for reference, disabling review',async()=>{
  let failed=false;const state=await init({destinations:async()=>[destination()],create:async()=>quote(),read:async()=>{if(failed)throw new DeliveryQuoteError('NETWORK_ERROR');return quote({status:'changed',invalidReasons:['DELIVERY_CHANGED']});}});
  await state.create();state.review(true);await state.refresh();assert.equal(state.getSnapshot().reviewed,false);state.review(true);assert.equal(state.getSnapshot().reviewed,false);failed=true;await state.refresh();assert.ok(state.getSnapshot().quote);assert.equal(state.getSnapshot().quotePhase,'error');
});
test('configuration version changes and explicit expiry clear review; destination refresh failures retain current selection',async()=>{
  let version=1,fail=false,now=Date.now();const state=createDeliveryQuoteState({destinations:async()=>{if(fail)throw new Error('offline');return[{...destination(),configurationVersion:version}];},create:async()=>quote()},{now:()=>now});state.sync(cart(),identity(),true);await tick();state.select(dropoff);await state.create();state.review(true);version=2;await state.reloadDestinations();assert.equal(state.getSnapshot().quote,null);assert.equal(state.getSnapshot().destinationId,dropoff);
  await state.create();state.review(true);now+=700000;state.expire();assert.equal(state.getSnapshot().reviewed,false);fail=true;await state.reloadDestinations();assert.equal(state.getSnapshot().destinations.length,1);assert.equal(state.getSnapshot().destinationId,dropoff);assert.equal(state.getSnapshot().phase,'error');
});
test('late responses for another identity/cart are ignored; quote readiness does not enable unsupported submission; owned history is enabled',async()=>{
  let finish;const state=await init({destinations:async()=>[destination()],create:()=>new Promise(resolve=>{finish=resolve;})});const pending=state.create();state.sync(cart(),identity(id),true);await tick();finish(quote());await pending;assert.equal(state.getSnapshot().quote,null);assert.equal(state.getSnapshot().studentId,id);
  assert.equal(operationalServiceReady('checkout','delivery-quote'),true);assert.equal(operationalServiceReady('checkout','submit'),false);assert.equal(operationalServiceReady('student','student-orders'),true);
});
