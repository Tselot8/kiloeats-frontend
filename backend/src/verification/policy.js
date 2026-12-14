import { ConfigurationError } from '../config.js';
export function loadVerificationPolicy(env,mode) {
  const value=env.STUDENT_MANUAL_REVIEW_POLICY||'disabled';
  if(!['disabled','local-external-attestation-v1'].includes(value)||(mode==='production'&&value!=='disabled'))throw new ConfigurationError('STUDENT_MANUAL_REVIEW_POLICY (enabled policy is local development/test only)');
  return Object.freeze({mode:value,approvalEnabled:value==='local-external-attestation-v1',evidenceUploadAvailable:false});
}
export const disabledVerificationPolicy=loadVerificationPolicy({},'test');
