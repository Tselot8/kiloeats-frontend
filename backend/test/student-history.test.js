import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStudentCancellation } from '../src/orders/submission.js';
import { parseOrderPage } from '../src/orders/pagination.js';
test('student cancellation accepts a version only, never client-selected ownership/status',()=>{assert.equal(parseStudentCancellation({version:1}),1);for(const body of [{},{version:'1'},{version:0},{version:1,status:'Cancelled'},{version:1,studentId:'other'},{version:1,reason:'anything'},null,[]])assert.throws(()=>parseStudentCancellation(body));});
test('student history uses bounded owned public-reference cursors, not demo IDs',()=>{const reference='KE-'+'a'.repeat(32);assert.deepEqual(parseOrderPage({before:reference,limit:'20'},{reference:true}),{before:reference,limit:20});for(const before of ['DEMO-1','unknown','//external.invalid','KE-'+ 'x'.repeat(32)])assert.throws(()=>parseOrderPage({before},{reference:true}));});
