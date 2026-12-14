import test from 'node:test';
import assert from 'node:assert/strict';
import { loadVerificationPolicy } from '../src/verification/policy.js';
import { parseVerificationCommand } from '../src/verification/routes.js';
test('approval policy is explicit, disabled by default and cannot be enabled in production',()=>{
  assert.equal(loadVerificationPolicy({},'production').approvalEnabled,false);
  assert.equal(loadVerificationPolicy({STUDENT_MANUAL_REVIEW_POLICY:'local-external-attestation-v1'},'test').approvalEnabled,true);
  for(const [value,mode]of [['enabled','test'],['local-external-attestation-v1','production']])assert.throws(()=>loadVerificationPolicy({STUDENT_MANUAL_REVIEW_POLICY:value},mode));
});
test('student request accepts only a positive version, never identity, evidence or outcome',()=>{
  assert.deepEqual(parseVerificationCommand({version:1}),{version:1});
  for(const body of [null,[],{}, {version:0},{version:1.5},...['studentId','campusId','document','idNumber','verification','reviewer','role'].map(key=>({version:1,[key]:'forbidden'}))])assert.throws(()=>parseVerificationCommand(body));
});
test('review requires a useful note and explicit attestation only for approval',()=>{
  const valid={version:1,decision:'verified',reason:'Synthetic outside enrollment check',enrollmentAttested:true};assert.deepEqual(parseVerificationCommand(valid,true),valid);
  for(const patch of [{enrollmentAttested:false},{enrollmentAttested:'true'},{reason:'short'},{reason:'x'.repeat(1001)},{reviewer:'self'},{decision:'pending'},{decision:'rejected'}])assert.throws(()=>parseVerificationCommand({...valid,...patch},true));
  assert.equal(parseVerificationCommand({...valid,decision:'rejected',enrollmentAttested:false},true).decision,'rejected');
});
