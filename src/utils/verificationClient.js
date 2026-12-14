import { restaurantUuid } from './restaurantProfileClient.js';
import { findCampus } from './studentBrowsing.js';
import { validateAdminReason } from '../../shared/adminAccess.js';
export class VerificationError extends Error {
  constructor(code,{status=0,uncertain=false}={}){super('Verification request could not be confirmed.');this.code=code;this.status=status;this.uncertain=uncertain;}
}
const invalid=()=>new VerificationError('MALFORMED_RESPONSE');
const positive=n=>Number.isInteger(n)&&n>0&&n<2147483647;
const date=s=>typeof s==='string'&&Number.isFinite(Date.parse(s));
const statuses=['not-submitted','pending','verified','rejected'];
function policy(row){if(!row||!['disabled','local-external-attestation-v1'].includes(row.mode)||row.approvalEnabled!==(row.mode==='local-external-attestation-v1')||row.evidenceUploadAvailable!==false)throw invalid();return row;}
export function parseVerificationAttempt(row,admin=false){
  if(!row||!restaurantUuid(row.id)||!positive(row.number)||!findCampus(row.campusId)||!statuses.slice(1).includes(row.status)||!positive(row.version)||!date(row.submittedAt)
    ||!(row.previousAttemptId===null||restaurantUuid(row.previousAttemptId))||(row.number===1)!==(row.previousAttemptId===null))throw invalid();
  if(admin&&(!restaurantUuid(row.studentId)||typeof row.studentName!=='string'||!row.studentName.trim()||row.studentName.length>500||!['active','disabled'].includes(row.accountStatus)))throw invalid();
  const r=row.review;
  if(row.status==='pending'?r!==null:!r||r.decision!==row.status||validateAdminReason(r.reason,true)||!date(r.at)||typeof r.enrollmentAttested!=='boolean'
    ||(r.decision==='verified'?r.enrollmentAttested!==true||r.policy!=='local-external-attestation-v1':r.enrollmentAttested!==false)||!['disabled','local-external-attestation-v1'].includes(r.policy)||(admin&&!restaurantUuid(r.actorId)))throw invalid();
  return row;
}
export function parseVerification(data,mode='student',id){
  policy(data?.policy);
  if(mode==='student'){
    const v=data.verification;if(!v||!statuses.includes(v.status)||!positive(v.version)||!findCampus(v.campusId)||!Array.isArray(data.attempts))throw invalid();
    data.attempts.forEach(row=>parseVerificationAttempt(row));validateHistory(data.attempts);
    if(data.attempts.length&&data.attempts.at(-1).status!==v.status)throw invalid();
  }else if(mode==='list'){
    if(!Array.isArray(data.requests))throw invalid();data.requests.forEach(row=>parseVerificationAttempt(row,true));
    if(new Set(data.requests.map(row=>row.id)).size!==data.requests.length)throw invalid();
  }else{
    parseVerificationAttempt(data.request,true);if(data.request.id!==id||!Array.isArray(data.history))throw invalid();
    data.history.forEach(row=>{parseVerificationAttempt(row,true);if(row.studentId!==data.request.studentId)throw invalid();});validateHistory(data.history);
    if(!data.history.some(row=>row.id===id&&JSON.stringify(row)===JSON.stringify(data.request)))throw invalid();
  }
  return data;
}
function validateHistory(rows){if(new Set(rows.map(row=>row.id)).size!==rows.length||rows.some((row,i)=>row.number!==i+1||row.previousAttemptId!==(i?rows[i-1].id:null)||i<rows.length-1&&row.status==='pending'))throw invalid();}
export function validateVerificationReview(draft,enabled){
  const errors={};if(!['verified','rejected'].includes(draft?.decision))errors.decision='Choose Approve or Reject.';
  if(draft?.decision==='verified'&&!enabled)errors.decision='Approval is disabled by the server review policy.';
  if(draft?.decision==='verified'&&draft.enrollmentAttested!==true)errors.enrollmentAttested='Confirm that enrollment was checked outside this app.';
  const reason=validateAdminReason(draft?.reason??'',true);if(reason)errors.reason=reason;return errors;
}
export function createVerificationClient({fetcher=(...args)=>fetch(...args),timeoutMs=10000}={}){
  let writing=false;
  async function request(url,{body,signal}={}){
    const mutation=body!==undefined,controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,timeoutMs);
    try{
      const response=await fetcher(url,{method:mutation?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,headers:{Accept:'application/json',...(mutation?{'Content-Type':'application/json','X-CSRF-Token':body.csrf}:{})},...(mutation?{body:JSON.stringify(body.payload)}:{})});
      if(!response.ok){let code='HTTP_ERROR';try{const data=await response.json();if(/^[A-Z_]{1,60}$/.test(data?.error?.code))code=data.error.code;}catch{/* Do not display arbitrary server data. */}throw new VerificationError(code,{status:response.status,uncertain:mutation&&response.status>=500});}
      if(response.status!==200||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw new VerificationError('MALFORMED_RESPONSE',{uncertain:mutation});
      try{return await response.json();}catch{throw new VerificationError('MALFORMED_RESPONSE',{uncertain:mutation});}
    }catch(error){if(error instanceof VerificationError)throw error;throw new VerificationError(controller.signal.aborted?'ABORTED':'NETWORK_ERROR',{uncertain:mutation});}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  const detailPath=id=>{if(!restaurantUuid(id))throw new VerificationError('INVALID_ATTEMPT');return `/api/admin/student-verifications/${id}`;};
  return Object.freeze({
    async read(mode,id,{signal}={}){return parseVerification(await request(mode==='student'?'/api/student/verification':mode==='list'?'/api/admin/student-verifications':detailPath(id),{signal}),mode,id);},
    async save(original,draft,actorId,{signal}={}){
      if(writing)throw new VerificationError('BUSY');const student=Boolean(original?.verification);
      if(!restaurantUuid(actorId)||!original||(student?!['not-submitted','rejected'].includes(original.verification.status):original.request?.studentId===actorId||original.request?.status!=='pending'||Object.keys(validateVerificationReview(draft,original.policy.approvalEnabled)).length))throw new VerificationError('INVALID_COMMAND');
      writing=true;try{
        const proof=await request('/auth/csrf',{signal});if(typeof proof?.csrfToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken))throw invalid();
        const payload=student?{version:original.verification.version}:{version:original.request.version,decision:draft.decision,reason:draft.reason.trim(),enrollmentAttested:draft.decision==='verified'};
        const raw=await request(student?'/api/student/verification/requests':`${detailPath(original.request.id)}/review`,{body:{csrf:proof.csrfToken,payload},signal});
        try{
          const result=parseVerification(raw,student?'student':'detail',original.request?.id);
          if(student){const latest=result.attempts.at(-1);if(result.verification.status!=='pending'||result.verification.version!==original.verification.version+1||latest?.number!==original.attempts.length+1||latest?.previousAttemptId!==(original.attempts.at(-1)?.id??null))throw invalid();}
          else{const r=result.request;if(r.status!==draft.decision||r.version!==original.request.version+1||r.review?.actorId!==actorId||r.review.reason!==draft.reason.trim())throw invalid();}
          return result;
        }catch{throw new VerificationError('MALFORMED_RESPONSE',{uncertain:true});}
      }finally{writing=false;}
    },
  });
}
export const VERIFICATION_CLIENT=createVerificationClient();
