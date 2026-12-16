import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseOrderSubmission } from '../src/orders/submission.js';
const command=()=>({source:'backend',quoteId:randomUUID(),operationKey:randomUUID(),delivery:{recipientName:'Synthetic Student',contactPhone:'+000 000 0000',handoffInstructions:'Synthetic test only'}});
test('submission parser rejects privilege-bearing fields, demo identifiers, prices and invalid personal fields',()=>{
  const c=command();for(const patch of [{studentId:randomUUID()},{status:'Accepted'},{totalMinor:1},{source:'demo'},{quoteId:'DEMO-Q1'},{operationKey:'guess'},{delivery:{...c.delivery,studentId:randomUUID()}},{delivery:{...c.delivery,recipientName:''}},{delivery:{...c.delivery,contactPhone:'abc'}},{delivery:{...c.delivery,handoffInstructions:'a'.repeat(501)}}])assert.throws(()=>parseOrderSubmission({...c,...patch}));
});
test('submission digest canonicalizes delivery but retains exact quote/content binding without storing delivery twice',()=>{
  const c=command(),p=parseOrderSubmission(c);assert.equal(p.hash.length,64);assert.equal(parseOrderSubmission({...c,delivery:{...c.delivery,recipientName:'  Synthetic Student  '}}).hash,p.hash);assert.notEqual(parseOrderSubmission({...c,delivery:{...c.delivery,handoffInstructions:'Changed'}}).hash,p.hash);assert.notEqual(parseOrderSubmission({...c,quoteId:randomUUID()}).hash,p.hash);
});
