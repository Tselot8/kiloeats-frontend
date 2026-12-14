import express from 'express';
import { ApiError, forbidden } from '../auth/errors.js';
import { requireAdmin } from '../auth/access.js';
import { uuid } from '../auth/validation.js';
import { trustedOrigins, csrfProtection } from '../auth/http.js';
import { csrfMatches } from '../auth/sessions.js';
import { validateAdminReason } from '../../../shared/adminAccess.js';
import { recordAccessAudit } from './audit.js';

const fields = `r.id,r.name,r.location,r.opening_hours,r.cuisine_type,r.approval_status,r.approval_version,r.created_at,
  ARRAY(SELECT campus_id FROM public.restaurant_campuses c WHERE c.restaurant_id=r.id ORDER BY campus_id) AS campus_ids,
  (r.applicant_user_id=$1 OR EXISTS(SELECT 1 FROM public.restaurant_staff_memberships m WHERE m.restaurant_id=r.id AND m.user_id=$1)) IS TRUE AS self_review`;
export const adminRestaurantDto = row => ({ id:row.id,name:row.name,location:row.location??'',openingHours:row.opening_hours??'',cuisineType:row.cuisine_type??'',
  campusIds:row.campus_ids,status:row.approval_status,version:row.approval_version,createdAt:row.created_at.toISOString(),selfReviewBlocked:row.self_review });
const conflict = () => new ApiError(409,'ACCESS_CONFLICT','This record changed or the action was already decided. Read the current record before making another decision.');
const invalid = () => new ApiError(400,'INVALID_ACCESS_COMMAND','Check the action, reason, account and expected version. Privileged or unknown fields are not accepted.');
export function parseAccessCommand(body, kind) {
  if(!['review','assign','revoke'].includes(kind))throw invalid();
  const keys = kind==='review'?['version','decision','reason']:kind==='assign'?['version','userId','reason']:['version','reason'];
  if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(key=>!keys.includes(key))
    || !Number.isInteger(body.version) || body.version<(kind==='assign'?0:1) || body.version>=2147483647) throw invalid();
  if (kind==='review' && !['approved','rejected'].includes(body.decision)) throw invalid();
  if (kind==='assign' && !uuid(body.userId)) throw invalid();
  const reason=body.reason??'';
  if(validateAdminReason(reason,kind==='revoke'||(kind==='review'&&body.decision==='rejected')))throw invalid();
  return { version:body.version,reason:reason.trim(),...(kind==='review'?{decision:body.decision}:kind==='assign'?{userId:body.userId.toLowerCase()}:{}) };
}
async function withAdmin(pool, req, write, targetUserId, operation) {
  const client=await pool.connect();
  try {
    await client.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ');const actorId=req.auth.session.user_id;
    const {rows:[actor]}=await client.query('SELECT role,account_status FROM public.users WHERE id=$1 FOR SHARE',[actorId]);
    if(!actor||actor.account_status!=='active')throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');
    if(actor.role!=='admin')throw forbidden();
    // Account locks precede sessions/restaurants, matching login, staff operations
    // and the local provisioner. The target is never promoted by this API.
    let target=null;
    if(targetUserId){
      if(targetUserId===actorId)throw new ApiError(403,'SELF_REVIEW','An admin cannot grant or review their own access.');
      if(!uuid(targetUserId))throw invalid();
      target=(await client.query('SELECT id,role,account_status FROM public.users WHERE id=$1 FOR SHARE',[targetUserId])).rows[0];
      if(!target||target.role!=='restaurant-staff')throw new ApiError(400,'INELIGIBLE_STAFF','Choose an existing restaurant-staff account. No role was changed.');
    }
    const {rows:[session]}=await client.query(`SELECT csrf_token FROM public.sessions WHERE token_hash=$1 AND user_id=$2
      AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp() FOR SHARE`,[req.auth.session.token_hash,actorId]);
    if(!session)throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');
    if(write&&!csrfMatches(session.csrf_token,req.get('X-CSRF-Token')))throw new ApiError(403,'CSRF_REJECTED','Refresh the CSRF proof before trying again.');
    const result=await operation(client,actorId,target);await client.query('COMMIT');return result;
  } catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
async function restaurantRow(client, id, actorId, write=false) {
  if(!uuid(id))throw new ApiError(404,'RESTAURANT_NOT_FOUND','Restaurant record not found.');
  if(write){
    const {rowCount}=await client.query('SELECT id FROM public.restaurants WHERE id=$1 FOR UPDATE',[id]);
    if(!rowCount)throw new ApiError(404,'RESTAURANT_NOT_FOUND','Restaurant record not found.');
  }
  const {rows:[row]}=await client.query(`SELECT ${fields} FROM public.restaurants r WHERE r.id=$2`,[actorId,id]);
  if(!row)throw new ApiError(404,'RESTAURANT_NOT_FOUND','Restaurant record not found.');
  if(write&&row.self_review)throw new ApiError(403,'SELF_REVIEW','Another admin must handle this related restaurant.');
  return row;
}
async function detail(client,id,actorId) {
  const row=await restaurantRow(client,id,actorId);
  const memberships=(await client.query(`SELECT m.user_id,u.display_name,u.account_status,m.approval_status,m.revoked_at,m.version
    FROM public.restaurant_staff_memberships m JOIN public.users u ON u.id=m.user_id WHERE m.restaurant_id=$1 ORDER BY u.id`,[id])).rows;
  const audit=(await client.query(`SELECT id,actor_user_id,actor_kind,target_user_id,action,reason,previous_status,status,target_version,recorded_at
    FROM public.restaurant_access_audit WHERE restaurant_id=$1 ORDER BY recorded_at,id`,[id])).rows;
  return { restaurant:adminRestaurantDto(row), memberships:memberships.map(m=>({userId:m.user_id,name:m.display_name,accountStatus:m.account_status,status:m.approval_status,revoked:m.revoked_at!==null,version:m.version})),
    audit:audit.map(a=>({id:a.id,actorId:a.actor_user_id,actorKind:a.actor_kind,targetUserId:a.target_user_id,action:a.action,reason:a.reason,previousStatus:a.previous_status,status:a.status,version:a.target_version,at:a.recorded_at.toISOString()})) };
}
export function createAdminRestaurantRouter({pool,auth,config}) {
  const router=express.Router();router.use(trustedOrigins(config,['GET','POST']),auth.loadSession,requireAdmin);
  const json=(req,_res,next)=>next(req.is('application/json')?undefined:new ApiError(415,'JSON_REQUIRED','Send an application/json body.'));
  router.get('/restaurants',async(req,res)=>{
    if(Object.keys(req.query).length)throw new ApiError(400,'INVALID_QUERY','Restaurant records do not accept query parameters.');
    const restaurants=await withAdmin(pool,req,false,null,async(client,actorId)=>(await client.query(`SELECT ${fields} FROM public.restaurants r ORDER BY r.created_at,r.id`,[actorId])).rows.map(adminRestaurantDto));res.json({restaurants});
  });
  router.get('/staff-accounts',async(req,res)=>{
    if(Object.keys(req.query).length)throw new ApiError(400,'INVALID_QUERY','Staff account list does not accept query parameters.');
    const accounts=await withAdmin(pool,req,false,null,async client=>(await client.query("SELECT id,display_name FROM public.users WHERE role='restaurant-staff' AND account_status='active' ORDER BY display_name,id")).rows.map(row=>({id:row.id,name:row.display_name})));res.json({accounts});
  });
  router.get('/restaurants/:restaurantId',async(req,res)=>res.json(await withAdmin(pool,req,false,null,(client,actorId)=>detail(client,req.params.restaurantId,actorId))));
  router.post('/restaurants/:restaurantId/review',csrfProtection,json,async(req,res)=>{
    const input=parseAccessCommand(req.body,'review');
    const result=await withAdmin(pool,req,true,null,async(client,actorId)=>{
      const row=await restaurantRow(client,req.params.restaurantId,actorId,true);
      if(row.approval_status!=='pending'||row.approval_version!==input.version)throw conflict();
      const {rows:[saved]}=await client.query('UPDATE public.restaurants SET approval_status=$2 WHERE id=$1 AND approval_version=$3 RETURNING approval_version',[row.id,input.decision,input.version]);if(!saved)throw conflict();
      await recordAccessAudit(client,{actorId,restaurantId:row.id,action:input.decision==='approved'?'restaurant-approved':'restaurant-rejected',reason:input.reason,previousStatus:row.approval_status,status:input.decision,version:saved.approval_version});
      return detail(client,row.id,actorId);
    });res.json(result);
  });
  router.post('/restaurants/:restaurantId/memberships',csrfProtection,json,async(req,res)=>{
    const input=parseAccessCommand(req.body,'assign');
    const result=await withAdmin(pool,req,true,input.userId,async(client,actorId,target)=>{
      const row=await restaurantRow(client,req.params.restaurantId,actorId,true);
      if(row.approval_status!=='approved'||target.account_status!=='active')throw new ApiError(400,'INELIGIBLE_STAFF','Assignment needs an active staff account and approved restaurant.');
      const {rows:[previous]}=await client.query('SELECT approval_status,version FROM public.restaurant_staff_memberships WHERE restaurant_id=$1 AND user_id=$2 FOR UPDATE',[row.id,input.userId]);
      if((previous?.version??0)!==input.version||previous?.approval_status==='approved')throw conflict();
      const {rows:[saved]}=previous?await client.query("UPDATE public.restaurant_staff_memberships SET approval_status='approved',revoked_at=NULL WHERE restaurant_id=$1 AND user_id=$2 AND version=$3 RETURNING version",[row.id,input.userId,input.version])
        :await client.query("INSERT INTO public.restaurant_staff_memberships(restaurant_id,user_id,approval_status) VALUES ($1,$2,'approved') RETURNING version",[row.id,input.userId]);
      if(!saved)throw conflict();
      await recordAccessAudit(client,{actorId,restaurantId:row.id,userId:input.userId,action:'staff-assigned',reason:input.reason,previousStatus:previous?.approval_status??null,status:'approved',version:saved.version});return detail(client,row.id,actorId);
    });res.json(result);
  });
  router.post('/restaurants/:restaurantId/memberships/:userId/revoke',csrfProtection,json,async(req,res)=>{
    const input=parseAccessCommand(req.body,'revoke');
    const result=await withAdmin(pool,req,true,req.params.userId,async(client,actorId)=>{
      const row=await restaurantRow(client,req.params.restaurantId,actorId,true);
      const {rows:[membership]}=await client.query('SELECT approval_status,version FROM public.restaurant_staff_memberships WHERE restaurant_id=$1 AND user_id=$2 FOR UPDATE',[row.id,req.params.userId]);
      if(!membership||membership.approval_status!=='approved'||membership.version!==input.version)throw conflict();
      const {rows:[saved]}=await client.query("UPDATE public.restaurant_staff_memberships SET approval_status='rejected',revoked_at=clock_timestamp() WHERE restaurant_id=$1 AND user_id=$2 AND version=$3 RETURNING version",[row.id,req.params.userId,input.version]);if(!saved)throw conflict();
      await recordAccessAudit(client,{actorId,restaurantId:row.id,userId:req.params.userId,action:'staff-revoked',reason:input.reason,previousStatus:'approved',status:'rejected',version:saved.version});return detail(client,row.id,actorId);
    });res.json(result);
  });
  router.use((_req,res)=>res.status(404).json({error:{code:'NOT_FOUND',message:'Admin restaurant route not found.'}}));return router;
}
