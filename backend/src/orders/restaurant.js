import express from 'express';
import { ApiError } from '../auth/errors.js';
import { requireRestaurantStaff } from '../auth/access.js';
import { trustedOrigins,csrfProtection } from '../auth/http.js';
import { withRestaurantAccess } from '../restaurants/access.js';
import { uuid } from '../auth/validation.js';
import { publicOrderReference } from '../../../shared/orderSubmission.js';
import { ORDER_ACTIONS,validDeclineReason,declineReason } from '../../../shared/orderLifecycle.js';
import { orderSnapshots } from './snapshots.js';
export function parseOrderTransition(action,body){
 const allowed=action==='decline'?['version','reason']:action==='deliver'?['version','handoffConfirmed']:['version'];
 if(!ORDER_ACTIONS[action]||!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!allowed.includes(key))||!Number.isInteger(body.version)||body.version<1||body.version>4||action==='decline'&&!validDeclineReason(body.reason)||action==='deliver'&&body.handoffConfirmed!==true)throw new ApiError(400,'INVALID_TRANSITION','Use the current version, a decline reason when declining, and explicit handoff confirmation when delivering.');
 return{version:body.version,reason:action==='decline'?declineReason(body.reason):''};
}
export function parseOrderPage(query){
 if(Object.keys(query).some(key=>!['limit','before'].includes(key))||query.limit!==undefined&&(typeof query.limit!=='string'||!/^([1-9]|1[0-9]|20)$/.test(query.limit))||query.before!==undefined&&!uuid(query.before))throw new ApiError(400,'INVALID_PAGE','Use a limit from 1 to 20 and a valid before cursor.');
 return{limit:query.limit===undefined?10:Number(query.limit),before:query.before?.toLowerCase()||null};
}
const missing=()=>new ApiError(404,'ORDER_NOT_FOUND','Order unavailable for this restaurant.');
export function createRestaurantOrderRouter({pool,auth,config}){
 const router=express.Router(),origin=trustedOrigins(config,['GET','POST']),root='/restaurants/:restaurantId/orders',guards=[origin,auth.loadSession,requireRestaurantStaff()];
 router.options([root,root+'/:reference',...Object.keys(ORDER_ACTIONS).map(action=>root+'/:reference/'+action)],origin);
 router.get(root,...guards,async(req,res)=>{
  const {limit,before}=parseOrderPage(req.query);
  const result=await withRestaurantAccess(pool,req,false,async(client,restaurant)=>{
   if(before&&!(await client.query('SELECT id FROM student_orders WHERE id=$1 AND restaurant_id=$2',[before,restaurant.id])).rowCount)throw new ApiError(400,'INVALID_PAGE','This cursor is unavailable for the selected restaurant.');
   const {rows}=await client.query(`SELECT * FROM student_orders WHERE restaurant_id=$1 AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM student_orders WHERE id=$2 AND restaurant_id=$1)) ORDER BY created_at DESC,id DESC LIMIT $3 FOR SHARE`,[restaurant.id,before,limit+1]);
   const page=rows.slice(0,limit);return{source:'backend',restaurantId:restaurant.id,orders:await orderSnapshots(client,page,{merchant:true}),nextCursor:rows.length>limit?page.at(-1).id:null};
  });res.json(result);
 });
 router.get(root+'/:reference',...guards,async(req,res)=>{
  if(!publicOrderReference(req.params.reference)||Object.keys(req.query).length)throw missing();
  const order=await withRestaurantAccess(pool,req,false,async(client,restaurant)=>{const {rows}=await client.query('SELECT * FROM student_orders WHERE restaurant_id=$1 AND public_reference=$2 FOR SHARE',[restaurant.id,req.params.reference]);if(!rows.length)throw missing();return(await orderSnapshots(client,rows,{merchant:true}))[0];});res.json({order});
 });
 for(const [action,transition]of Object.entries(ORDER_ACTIONS))router.post(root+'/:reference/'+action,...guards,csrfProtection,async(req,res)=>{
  if(!req.is('application/json'))throw new ApiError(415,'JSON_REQUIRED','Send application/json.');if(!publicOrderReference(req.params.reference)||Object.keys(req.query).length)throw missing();const input=parseOrderTransition(action,req.body);
  const order=await withRestaurantAccess(pool,req,true,async(client,restaurant)=>{
   const {rows:[current]}=await client.query('SELECT * FROM student_orders WHERE restaurant_id=$1 AND public_reference=$2 FOR UPDATE',[restaurant.id,req.params.reference]);if(!current)throw missing();
   if(current.version!==input.version||current.status!==transition.from)throw new ApiError(409,'ORDER_CONFLICT','This order changed or cannot take that action. Read its current status before another decision.');
   const {rows:[saved]}=await client.query('UPDATE student_orders SET status=$3,version=version+1 WHERE id=$1 AND restaurant_id=$2 AND version=$4 RETURNING *',[current.id,restaurant.id,transition.to,input.version]);
   if(!saved)throw new ApiError(409,'ORDER_CONFLICT','Read the current order before another decision.');
   await client.query('INSERT INTO student_order_status_history(order_id,actor_id,status,previous_status,reason,order_version,recorded_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp())',[current.id,req.auth.session.user_id,transition.to,current.status,input.reason,saved.version]);
   return(await orderSnapshots(client,[saved],{merchant:true}))[0];
  });res.json({order});
 });return router;
}
