import express from 'express';
import { ApiError,forbidden } from '../auth/errors.js';
import { requireStudent,requireAdmin } from '../auth/access.js';
import { uuid } from '../auth/validation.js';
import { trustedOrigins,csrfProtection } from '../auth/http.js';
import { csrfMatches } from '../auth/sessions.js';
import { validateAdminReason } from '../../../shared/adminAccess.js';
import { disabledVerificationPolicy } from './policy.js';
const conflict=()=>new ApiError(409,'VERIFICATION_CONFLICT','Verification changed or a request/decision already exists. Read the current state before another action.');
export function parseVerificationCommand(body,review=false) {
  const keys=review?['version','decision','reason','enrollmentAttested']:['version'];
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!keys.includes(key))||!Number.isInteger(body.version)||body.version<1||body.version>=2147483647)throw new ApiError(400,'INVALID_VERIFICATION','Use the documented versioned verification request only.');
  if(!review)return{version:body.version};
  if(!['verified','rejected'].includes(body.decision)||validateAdminReason(body.reason,true)||typeof body.enrollmentAttested!=='boolean'
    ||(body.decision==='verified'&&!body.enrollmentAttested)||(body.decision==='rejected'&&body.enrollmentAttested))throw new ApiError(400,'INVALID_VERIFICATION','Choose a decision, give a useful review note/rejection reason, and attest enrollment only when approving.');
  return{version:body.version,decision:body.decision,reason:body.reason.trim(),enrollmentAttested:body.enrollmentAttested};
}
async function access(pool,req,role,write,studentId,operation){
  const client=await pool.connect();try{
    await client.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ');const actorId=req.auth.session.user_id;
    const {rows:[actor]}=await client.query('SELECT role,account_status FROM users WHERE id=$1 FOR SHARE',[actorId]);
    if(!actor||actor.account_status!=='active')throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');if(actor.role!==role)throw forbidden();
    if(studentId&&studentId!==actorId){
      const {rows:[target]}=await client.query('SELECT role,account_status FROM users WHERE id=$1 FOR SHARE',[studentId]);
      if(!target||target.role!=='student'||(write&&target.account_status!=='active'))throw new ApiError(409,'STUDENT_UNAVAILABLE','The student account is not currently eligible for review.');
    }
    const {rows:[session]}=await client.query(`SELECT csrf_token FROM sessions WHERE token_hash=$1 AND user_id=$2 AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp() FOR SHARE`,[req.auth.session.token_hash,actorId]);
    if(!session)throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');if(write&&!csrfMatches(session.csrf_token,req.get('X-CSRF-Token')))throw new ApiError(403,'CSRF_REJECTED','Refresh the CSRF proof before trying again.');
    const result=await operation(client,actorId);await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
const requestColumns=`a.id,a.student_id,a.campus_id,a.attempt_number,a.previous_attempt_id,a.status,a.version,a.submitted_at,
  u.display_name,u.account_status,r.actor_id,r.decision,r.reason,r.enrollment_attested,r.manual_policy,r.reviewed_at`;
const requestFrom='student_verification_attempts a JOIN users u ON u.id=a.student_id LEFT JOIN student_verification_reviews r ON r.attempt_id=a.id';
export const verificationAttemptDto=(row,admin=false)=>({id:row.id,number:row.attempt_number,campusId:row.campus_id,status:row.status,version:row.version,submittedAt:row.submitted_at.toISOString(),previousAttemptId:row.previous_attempt_id,
  ...(admin?{studentId:row.student_id,studentName:row.display_name,accountStatus:row.account_status}:{}),
  review:row.decision?{decision:row.decision,reason:row.reason,enrollmentAttested:row.enrollment_attested,policy:row.manual_policy,at:row.reviewed_at.toISOString(),...(admin?{actorId:row.actor_id}:{})}:null});
async function history(client,studentId,admin=false){return(await client.query(`SELECT ${requestColumns} FROM ${requestFrom} WHERE a.student_id=$1 ORDER BY a.attempt_number`,[studentId])).rows.map(row=>verificationAttemptDto(row,admin));}
async function ownState(client,studentId,policy){
  const {rows:[profile]}=await client.query('SELECT campus_id,verification_status,verification_version FROM student_profiles WHERE user_id=$1',[studentId]);
  if(!profile)throw new ApiError(503,'VERIFICATION_UNAVAILABLE','Student profile is unavailable.');
  return{verification:{status:profile.verification_status,version:profile.verification_version,campusId:profile.campus_id},attempts:await history(client,studentId),policy};
}
async function detail(client,id,policy){
  const {rows:[row]}=await client.query(`SELECT ${requestColumns} FROM ${requestFrom} WHERE a.id=$1`,[id]);if(!row)throw new ApiError(404,'VERIFICATION_NOT_FOUND','Verification request not found.');
  return{request:verificationAttemptDto(row,true),history:await history(client,row.student_id,true),policy};
}
export function createVerificationRouter({pool,auth,config,policy=disabledVerificationPolicy}){
  const router=express.Router(),origin=trustedOrigins(config,['GET','POST']);
  const json=(req,_res,next)=>next(req.is('application/json')?undefined:new ApiError(415,'JSON_REQUIRED','Send an application/json body.'));
  const student=[origin,auth.loadSession,requireStudent],admin=[origin,auth.loadSession,requireAdmin];
  const own='/student/verification',root='/admin/student-verifications';
  router.options([own,own+'/requests',root,root+'/:attemptId',root+'/:attemptId/review'],origin);
  router.get(own,...student,async(req,res)=>{
    if(Object.keys(req.query).length)throw new ApiError(400,'INVALID_QUERY','Verification identity is derived from the session, not query fields.');
    res.json(await access(pool,req,'student',false,null,(client,id)=>ownState(client,id,policy)));
  });
  router.post(own+'/requests',...student,csrfProtection,json,async(req,res)=>{
    const input=parseVerificationCommand(req.body);
    const result=await access(pool,req,'student',true,null,async(client,id)=>{
      const {rows:[profile]}=await client.query('SELECT campus_id,verification_status,verification_version FROM student_profiles WHERE user_id=$1 FOR UPDATE',[id]);
      if(!profile)throw new ApiError(503,'VERIFICATION_UNAVAILABLE','Student profile is unavailable.');
      const {rows:[previous]}=await client.query('SELECT id,attempt_number,status FROM student_verification_attempts WHERE student_id=$1 ORDER BY attempt_number DESC LIMIT 1',[id]);
      if(profile.verification_version!==input.version||!['not-submitted','rejected'].includes(profile.verification_status)||previous?.status==='pending')throw conflict();
      await client.query('INSERT INTO student_verification_attempts(student_id,campus_id,attempt_number,previous_attempt_id) VALUES ($1,$2,$3,$4)',[id,profile.campus_id,(previous?.attempt_number??0)+1,previous?.id??null]);
      await client.query("UPDATE student_profiles SET verification_status='pending' WHERE user_id=$1 AND verification_version=$2",[id,input.version]);return ownState(client,id,policy);
    });res.json(result);
  });
  router.get(root,...admin,async(req,res)=>{
    if(Object.keys(req.query).length)throw new ApiError(400,'INVALID_QUERY','Verification list does not accept query fields.');
    const requests=await access(pool,req,'admin',false,null,async client=>(await client.query(`SELECT ${requestColumns} FROM ${requestFrom} ORDER BY a.submitted_at,a.id`)).rows.map(row=>verificationAttemptDto(row,true)));res.json({requests,policy});
  });
  router.get(root+'/:attemptId',...admin,async(req,res)=>{
    if(!uuid(req.params.attemptId))throw new ApiError(404,'VERIFICATION_NOT_FOUND','Verification request not found.');
    res.json(await access(pool,req,'admin',false,null,client=>detail(client,req.params.attemptId,policy)));
  });
  router.post(root+'/:attemptId/review',...admin,csrfProtection,json,async(req,res)=>{
    const input=parseVerificationCommand(req.body,true);if(!uuid(req.params.attemptId))throw new ApiError(404,'VERIFICATION_NOT_FOUND','Verification request not found.');
    if(input.decision==='verified'&&!policy.approvalEnabled)throw new ApiError(403,'MANUAL_REVIEW_DISABLED','Approval is disabled until an explicit server-side manual-review policy is configured. Requests are not proof of enrollment.');
    const {rows:[lookup]}=await pool.query('SELECT student_id FROM student_verification_attempts WHERE id=$1',[req.params.attemptId]);if(!lookup)throw new ApiError(404,'VERIFICATION_NOT_FOUND','Verification request not found.');
    if(lookup.student_id===req.auth.session.user_id)throw new ApiError(403,'SELF_REVIEW','Another admin must review this request.');
    const result=await access(pool,req,'admin',true,lookup.student_id,async(client,actorId)=>{
      if(actorId===lookup.student_id)throw new ApiError(403,'SELF_REVIEW','Another admin must review this request.');
      const {rows:[profile]}=await client.query('SELECT verification_status FROM student_profiles WHERE user_id=$1 FOR UPDATE',[lookup.student_id]);
      const {rows:[attempt]}=await client.query('SELECT student_id,status,version FROM student_verification_attempts WHERE id=$1 FOR UPDATE',[req.params.attemptId]);
      if(!attempt||attempt.student_id!==lookup.student_id||attempt.status!=='pending'||attempt.version!==input.version||profile?.verification_status!=='pending')throw conflict();
      const {rows:[saved]}=await client.query('UPDATE student_verification_attempts SET status=$2 WHERE id=$1 AND version=$3 RETURNING version',[req.params.attemptId,input.decision,input.version]);if(!saved)throw conflict();
      await client.query(`INSERT INTO student_verification_reviews(attempt_id,actor_id,decision,reason,enrollment_attested,manual_policy,target_version) VALUES ($1,$2,$3,$4,$5,$6,$7)`,[req.params.attemptId,actorId,input.decision,input.reason,input.enrollmentAttested,policy.mode,saved.version]);
      await client.query('UPDATE student_profiles SET verification_status=$2 WHERE user_id=$1',[lookup.student_id,input.decision]);return detail(client,req.params.attemptId,policy);
    });res.json(result);
  });
  return router;
}
