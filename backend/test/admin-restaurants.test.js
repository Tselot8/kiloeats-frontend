import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAccessCommand, adminRestaurantDto } from '../src/admin/restaurants.js';
const id='20000000-0000-4000-8000-000000000001';
test('admin commands are flat/versioned, with useful required rejection/revocation reasons',()=>{
  assert.deepEqual(parseAccessCommand({version:1,decision:'approved'},'review'),{version:1,decision:'approved',reason:''});
  assert.deepEqual(parseAccessCommand({version:0,userId:id,reason:' Explicit staff assignment '},'assign'),{version:0,userId:id,reason:'Explicit staff assignment'});
  for(const body of [{version:1,decision:'rejected'},{version:1,decision:'rejected',reason:'short'},{version:0,decision:'approved'},{version:'1',decision:'approved'},{version:1,decision:'pending'}])assert.throws(()=>parseAccessCommand(body,'review'));
  assert.throws(()=>parseAccessCommand({version:1},'revoke'));assert.throws(()=>parseAccessCommand({version:0,reason:'Useful synthetic revocation'},'revoke'));
});
test('unknown privileged fields, long/control reasons and forged identity/version data are rejected',()=>{
  for(const key of ['role','actorId','approval_status','applicantId','restaurantId','campusIds','password','memberships','targetVersion','revokedAt'])assert.throws(()=>parseAccessCommand({version:1,decision:'approved',[key]:'forbidden'},'review'));
  for(const reason of [null,'x'.repeat(1001),'bad\nreason'])assert.throws(()=>parseAccessCommand({version:1,decision:'rejected',reason},'review'));
  for(const userId of ['bad',null,12])assert.throws(()=>parseAccessCommand({version:0,userId},'assign'));
});
test('admin record DTO uses recorded business/access data without inventing applicants or exposing credentials',()=>{
  assert.deepEqual(adminRestaurantDto({id,name:'Synthetic record',campus_ids:[],approval_status:'pending',approval_version:1,created_at:new Date('2026-01-01Z'),self_review:false,password_hash:'private',applicant_user_id:null}),
    {id,name:'Synthetic record',location:'',openingHours:'',cuisineType:'',campusIds:[],status:'pending',version:1,createdAt:'2026-01-01T00:00:00.000Z',selfReviewBlocked:false});
});
