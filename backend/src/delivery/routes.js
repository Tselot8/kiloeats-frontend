import express from 'express';
import { ApiError,forbidden } from '../auth/errors.js';
import { requireStudent,requireVerifiedStudent } from '../auth/access.js';
import { trustedOrigins,csrfProtection } from '../auth/http.js';
import { csrfMatches } from '../auth/sessions.js';
import { uuid } from '../auth/validation.js';
export const QUOTE_TTL_SECONDS=600;
const invalid=()=>new ApiError(400,'INVALID_QUOTE','Use backend restaurant/campus/destination IDs and 1–50 distinct items with positive safe integer quantities. Do not send prices, totals or personal details.');
const keys=(value,allowed)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>allowed.includes(key));
export function parseQuoteCommand(body){
  if(!keys(body,['source','schemaVersion','restaurantId','campusId','dropoffId','items'])||body.source!=='backend'||body.schemaVersion!==2||!uuid(body.restaurantId)||!uuid(body.dropoffId)||typeof body.campusId!=='string'||body.campusId.length>80
    ||!Array.isArray(body.items)||!body.items.length||body.items.length>50)throw invalid();
  const items=body.items.map(row=>{if(!keys(row,['itemId','quantity'])||!uuid(row.itemId)||!Number.isSafeInteger(row.quantity)||row.quantity<1)throw invalid();return{itemId:row.itemId.toLowerCase(),quantity:row.quantity};}).sort((a,b)=>a.itemId.localeCompare(b.itemId));
  if(new Set(items.map(row=>row.itemId)).size!==items.length)throw invalid();
  return{restaurantId:body.restaurantId.toLowerCase(),campusId:body.campusId,dropoffId:body.dropoffId.toLowerCase(),items};
}
export function quoteTotals(items,feeMinor){
  if(!Number.isInteger(feeMinor)||feeMinor<0||feeMinor>=10000)throw invalid();
  let subtotal=0n,quantity=0n;for(const row of items){if(!Number.isSafeInteger(row.quantity)||row.quantity<1||!Number.isInteger(row.unitPriceMinor)||row.unitPriceMinor<0)throw invalid();subtotal+=BigInt(row.quantity)*BigInt(row.unitPriceMinor);quantity+=BigInt(row.quantity);}
  const total=subtotal+BigInt(feeMinor);if(total>BigInt(Number.MAX_SAFE_INTEGER)||quantity>BigInt(Number.MAX_SAFE_INTEGER))throw invalid();
  return{subtotalMinor:Number(subtotal),deliveryFeeMinor:feeMinor,totalMinor:Number(total)};
}
export async function withStudentTransaction(pool,req,verified,write,operation){
  const client=await pool.connect();try{
    await client.query('BEGIN');const userId=req.auth.session.user_id;
    const {rows:[user]}=await client.query('SELECT role,account_status FROM users WHERE id=$1 FOR SHARE',[userId]);
    if(!user||user.account_status!=='active')throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');if(user.role!=='student')throw forbidden();
    const {rows:[session]}=await client.query('SELECT csrf_token FROM sessions WHERE token_hash=$1 AND user_id=$2 AND idle_expires_at>clock_timestamp() AND absolute_expires_at>clock_timestamp() FOR SHARE',[req.auth.session.token_hash,userId]);
    if(!session)throw new ApiError(401,'LOGIN_REQUIRED','Sign in to continue.');if(write&&!csrfMatches(session.csrf_token,req.get('X-CSRF-Token')))throw new ApiError(403,'CSRF_REJECTED','Refresh the CSRF proof.');
    const {rows:[profile]}=await client.query('SELECT verification_status,verification_version FROM student_profiles WHERE user_id=$1 FOR SHARE',[userId]);
    if(!profile)throw new ApiError(503,'IDENTITY_UNAVAILABLE','Student profile unavailable.');if(verified&&profile.verification_status!=='verified')throw new ApiError(403,'VERIFICATION_REQUIRED','Current student verification is required for quotes.');
    const result=await operation(client,userId,profile);await client.query('COMMIT');return result;
  }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
}
async function restaurantContext(client,id,campusId){
  const {rows:[restaurant]}=await client.query("SELECT id,name,approval_version FROM restaurants WHERE id=$1 AND approval_status='approved' FOR SHARE",[id]);
  if(!restaurant)throw new ApiError(404,'RESTAURANT_NOT_FOUND','This restaurant is not available.');
  const {rows:[coverage]}=await client.query('SELECT coverage_version FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id=$2 FOR SHARE',[id,campusId]);
  if(!coverage)throw new ApiError(409,'CAMPUS_NOT_SERVED','This restaurant does not serve that campus.');return{restaurant,coverage};
}
export async function readQuote(client,id,studentId,profile){
  const {rows:[q]}=await client.query('SELECT *,expires_at<=clock_timestamp() AS expired FROM delivery_quotes WHERE id=$1 AND student_id=$2',[id,studentId]);
  if(!q)throw new ApiError(404,'QUOTE_NOT_FOUND','This quote is unavailable for the current student.');
  const {rows}=await client.query('SELECT item_id,name,quantity,unit_price_minor,item_version FROM delivery_quote_items WHERE quote_id=$1 ORDER BY item_id',[id]);
  const reasons=[];
  if(q.expired)reasons.push('EXPIRED');if(q.student_verification_version!==profile.verification_version)reasons.push('VERIFICATION_CHANGED');
  const {rows:[r]}=await client.query('SELECT approval_status,approval_version,name FROM restaurants WHERE id=$1 FOR SHARE',[q.restaurant_id]);
  if(!r||r.approval_status!=='approved'||r.approval_version!==q.restaurant_version||r.name!==q.restaurant_name)reasons.push('RESTAURANT_CHANGED');
  const {rows:[coverage]}=await client.query('SELECT coverage_version FROM restaurant_campuses WHERE restaurant_id=$1 AND campus_id=$2 FOR SHARE',[q.restaurant_id,q.campus_id]);
  if(coverage?.coverage_version!==q.coverage_version)reasons.push('COVERAGE_CHANGED');
  const {rows:[dropoff]}=await client.query('SELECT version,is_active,campus_id FROM campus_dropoffs WHERE id=$1 FOR SHARE',[q.dropoff_id]);
  if(!dropoff?.is_active||dropoff.version!==q.dropoff_version||dropoff.campus_id!==q.campus_id)reasons.push('DESTINATION_CHANGED');
  const {rows:[config]}=await client.query('SELECT version,is_active,fee_minor FROM restaurant_delivery_configs WHERE id=$1 FOR SHARE',[q.config_id]);
  if(!config?.is_active||config.version!==q.config_version||config.fee_minor!==q.fee_minor)reasons.push('DELIVERY_CHANGED');
  const {rows:current}=await client.query('SELECT id,restaurant_id,version,is_available,archived_at FROM restaurant_menu_items WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[rows.map(row=>row.item_id)]);
  if(rows.length===0||rows.some(row=>{const item=current.find(item=>item.id===row.item_id);return!item||item.restaurant_id!==q.restaurant_id||!item.is_available||item.archived_at||item.version!==row.item_version;}))reasons.push('CATALOG_CHANGED');
  return{source:'backend',schemaVersion:1,id:q.id,studentId:q.student_id,restaurantId:q.restaurant_id,restaurantName:q.restaurant_name,campusId:q.campus_id,
    dropoff:{id:q.dropoff_id,name:q.dropoff_name,version:q.dropoff_version},configurationVersion:q.config_version,
    items:rows.map(row=>({itemId:row.item_id,name:row.name,quantity:Number(row.quantity),unitPriceMinor:row.unit_price_minor,version:row.item_version})),
    subtotalMinor:Number(q.subtotal_minor),deliveryFeeMinor:q.fee_minor,totalMinor:Number(q.total_minor),currency:'ETB',paymentMethod:'cash-on-delivery',
    createdAt:q.created_at.toISOString(),expiresAt:q.expires_at.toISOString(),status:reasons.length?(q.expired?'expired':'changed'):'valid',invalidReasons:reasons};
}
export function createDeliveryRouter({pool,auth,config}){
  const router=express.Router(),origin=trustedOrigins(config,['GET','POST']),root='/student/delivery',student=[origin,auth.loadSession,requireStudent],verified=[origin,auth.loadSession,requireVerifiedStudent];
  router.options([root+'/destinations',root+'/quotes',root+'/quotes/:quoteId'],origin);
  router.get(root+'/destinations',...student,async(req,res)=>{
    if(!keys(req.query,['restaurantId','campusId'])||!uuid(req.query.restaurantId)||typeof req.query.campusId!=='string'||req.query.campusId.length>80)throw invalid();
    const result=await withStudentTransaction(pool,req,false,false,async client=>{
      await restaurantContext(client,req.query.restaurantId,req.query.campusId);
      const {rows}=await client.query(`SELECT d.id,d.name,d.campus_id,d.version,c.version AS config_version FROM campus_dropoffs d JOIN restaurant_delivery_configs c ON c.dropoff_id=d.id AND c.campus_id=d.campus_id
        WHERE c.restaurant_id=$1 AND d.campus_id=$2 AND d.is_active AND c.is_active ORDER BY lower(d.name),d.id FOR SHARE OF d,c`,[req.query.restaurantId,req.query.campusId]);
      return{source:'backend',restaurantId:req.query.restaurantId.toLowerCase(),campusId:req.query.campusId,destinations:rows.map(row=>({id:row.id,name:row.name,campusId:row.campus_id,version:row.version,configurationVersion:row.config_version}))};
    });res.json(result);
  });
  router.post(root+'/quotes',...verified,csrfProtection,async(req,res)=>{
    if(!req.is('application/json'))throw new ApiError(415,'JSON_REQUIRED','Send application/json.');const input=parseQuoteCommand(req.body);
    const result=await withStudentTransaction(pool,req,true,true,async(client,studentId,profile)=>{
      const {restaurant,coverage}=await restaurantContext(client,input.restaurantId,input.campusId);
      const {rows:[dropoff]}=await client.query('SELECT id,name,version FROM campus_dropoffs WHERE id=$1 AND campus_id=$2 AND is_active FOR SHARE',[input.dropoffId,input.campusId]);
      const {rows:[delivery]}=await client.query('SELECT id,version,fee_minor FROM restaurant_delivery_configs WHERE restaurant_id=$1 AND dropoff_id=$2 AND campus_id=$3 AND is_active FOR SHARE',[input.restaurantId,input.dropoffId,input.campusId]);
      if(!dropoff||!delivery)throw new ApiError(409,'DESTINATION_UNAVAILABLE','This destination has no active delivery configuration. It is not implicitly free.');
      const {rows}=await client.query('SELECT id,name,price_minor,version,is_available,archived_at,restaurant_id FROM restaurant_menu_items WHERE id=ANY($1::uuid[]) ORDER BY id FOR SHARE',[input.items.map(row=>row.itemId)]);
      if(rows.length!==input.items.length||rows.some(row=>row.restaurant_id!==input.restaurantId||!row.is_available||row.archived_at))throw new ApiError(409,'CATALOG_CHANGED','Some items are unavailable, archived or do not belong to this restaurant. Recheck the cart.');
      const items=input.items.map(item=>({...item,...{name:rows.find(row=>row.id===item.itemId).name,unitPriceMinor:rows.find(row=>row.id===item.itemId).price_minor}})),totals=quoteTotals(items,delivery.fee_minor);
      const {rows:[saved]}=await client.query(`INSERT INTO delivery_quotes(student_id,student_verification_version,restaurant_id,restaurant_name,restaurant_version,campus_id,coverage_version,dropoff_id,dropoff_name,dropoff_version,config_id,config_version,subtotal_minor,fee_minor,total_minor,expires_at)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,clock_timestamp()+$16*interval '1 second') RETURNING id`,[studentId,profile.verification_version,restaurant.id,restaurant.name,restaurant.approval_version,input.campusId,coverage.coverage_version,dropoff.id,dropoff.name,dropoff.version,delivery.id,delivery.version,totals.subtotalMinor,totals.deliveryFeeMinor,totals.totalMinor,QUOTE_TTL_SECONDS]);
      for(const item of items)await client.query('INSERT INTO delivery_quote_items(quote_id,item_id,name,quantity,unit_price_minor,item_version) VALUES ($1,$2,$3,$4,$5,$6)',[saved.id,item.itemId,item.name,item.quantity,item.unitPriceMinor,rows.find(row=>row.id===item.itemId).version]);
      return readQuote(client,saved.id,studentId,profile);
    });res.json({quote:result});
  });
  router.get(root+'/quotes/:quoteId',...verified,async(req,res)=>{
    if(!uuid(req.params.quoteId)||Object.keys(req.query).length)throw new ApiError(404,'QUOTE_NOT_FOUND','Quote unavailable.');
    res.json({quote:await withStudentTransaction(pool,req,true,false,(client,id,profile)=>readQuote(client,req.params.quoteId,id,profile))});
  });
  return router;
}
