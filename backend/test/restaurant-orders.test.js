import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseOrderTransition,parseOrderPage } from '../src/orders/restaurant.js';
test('transition commands are strict, versioned, reasoned and require handoff attestation',()=>{
 assert.deepEqual(parseOrderTransition('decline',{version:1,reason:'  Synthetic capacity limit  '}),{version:1,reason:'Synthetic capacity limit'});assert.deepEqual(parseOrderTransition('deliver',{version:3,handoffConfirmed:true}),{version:3,reason:''});
 for(const [action,body]of [['accept',{version:1,studentId:randomUUID()}],['accept',{version:0}],['decline',{version:1,reason:''}],['decline',{version:1,reason:'a'.repeat(501)}],['deliver',{version:3}],['delete',{version:4}]])assert.throws(()=>parseOrderTransition(action,body));
});
test('cursor pagination bounds values and rejects unknown/multiple parameters',()=>{assert.deepEqual(parseOrderPage({}),{limit:10,before:null});assert.equal(parseOrderPage({limit:'20',before:randomUUID()}).limit,20);for(const input of [{limit:'21'},{limit:'0'},{limit:'1.5'},{limit:['1','2']},{before:'unknown'},{status:'Pending'}])assert.throws(()=>parseOrderPage(input));});
