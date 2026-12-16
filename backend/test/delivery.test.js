import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeliveryConfig } from '../src/delivery/configure.js';
import { parseQuoteCommand,quoteTotals } from '../src/delivery/routes.js';
const id='30000000-0000-4000-8000-000000000001';
test('delivery configuration needs explicit fee, activation, assessment and versioned updates',()=>{
  const fee={action:'create-fee',restaurantId:id,dropoffId:id,feeMinor:9999,active:true,assessmentConfirmed:true};assert.equal(parseDeliveryConfig(fee).feeMinor,9999);
  for(const patch of [{feeMinor:undefined},{feeMinor:-1},{feeMinor:10000},{feeMinor:1.5},{feeMinor:'0'},{active:undefined},{assessmentConfirmed:false},{distance:123},{action:'update-fee',id,version:0}])assert.throws(()=>parseDeliveryConfig({...fee,...patch}));
  assert.equal(parseDeliveryConfig({...fee,feeMinor:0}).feeMinor,0);
});
test('quote command rejects totals, identity, personal data, duplicate/mixed source IDs and unsafe quantities',()=>{
  const body={source:'backend',schemaVersion:2,restaurantId:id,campusId:'aau-4k',dropoffId:id,items:[{itemId:id,quantity:2}]};assert.equal(parseQuoteCommand(body).items[0].quantity,2);
  for(const patch of [{source:'demo'},{schemaVersion:1},{studentId:id},{subtotalMinor:0},{recipientName:'Not accepted'},{contactPhone:'Not accepted'},{handoffInstructions:'Not accepted'},{items:[]},{items:[{itemId:id,quantity:0}]},{items:[{itemId:id,quantity:1.5}]},{items:[{itemId:id,quantity:Number.MAX_SAFE_INTEGER+1}]},{items:[{itemId:id,quantity:1,priceMinor:0}]},{items:[{itemId:id,quantity:1},{itemId:id,quantity:2}]}])assert.throws(()=>parseQuoteCommand({...body,...patch}));
});
test('authoritative totals use exact integer arithmetic, fee bounds and safe aggregate ranges',()=>{
  assert.deepEqual(quoteTotals([{quantity:3,unitPriceMinor:12345}],9999),{subtotalMinor:37035,deliveryFeeMinor:9999,totalMinor:47034});
  assert.equal(quoteTotals([{quantity:2,unitPriceMinor:0}],0).totalMinor,0);
  for(const fee of [-1,10000,1.5,Infinity])assert.throws(()=>quoteTotals([{quantity:1,unitPriceMinor:1}],fee));
  assert.throws(()=>quoteTotals([{quantity:Number.MAX_SAFE_INTEGER,unitPriceMinor:2}],0));assert.throws(()=>quoteTotals([{quantity:Number.MAX_SAFE_INTEGER,unitPriceMinor:0},{quantity:1,unitPriceMinor:0}],0));
});
