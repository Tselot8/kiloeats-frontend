import express from 'express';
import { orderSnapshots } from './snapshots.js';
import { parseOrderPage } from './pagination.js';
import { createHash } from 'node:crypto';
import { ApiError } from '../auth/errors.js';
import { uuid } from '../auth/validation.js';
import { requireStudent,requireVerifiedStudent } from '../auth/access.js';
import { csrfProtection,trustedOrigins } from '../auth/http.js';
import { withStudentTransaction,readQuote,quoteTotals } from '../delivery/routes.js';
import { validateOrderDelivery,publicOrderReference } from '../../../shared/orderSubmission.js';
const bad=()=>new ApiError(400,'INVALID_ORDER','Use the documented backend quote, operation key and valid recipient/contact/handoff fields only.');
export function parseOrderSubmission(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!['source','quoteId','operationKey','delivery'].includes(key))||body.source!=='backend'||!uuid(body.quoteId)||!uuid(body.operationKey)
    ||!body.delivery||typeof body.delivery!=='object'||Array.isArray(body.delivery)||Object.keys(body.delivery).some(key=>!['recipientName','contactPhone','handoffInstructions'].includes(key))||['recipientName','contactPhone'].some(key=>typeof body.delivery[key]!=='string')
    ||body.delivery.handoffInstructions!==undefined&&typeof body.delivery.handoffInstructions!=='string')throw bad();
  const {delivery,errors}=validateOrderDelivery(body.delivery);if(Object.keys(errors).length)throw bad();
  const quoteId=body.quoteId.toLowerCase(),operationKey=body.operationKey.toLowerCase();
  return{quoteId,operationKey,delivery,hash:createHash('sha256').update(JSON.stringify({quoteId,delivery})).digest('hex')};
}
const lockKey=(studentId,operationKey)=>`order-submission:${studentId}:${operationKey}`;
export function parseStudentCancellation(body){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='version')||!Number.isInteger(body.version)||body.version<1||body.version>4)throw new ApiError(400,'INVALID_CANCELLATION','Send the current order version only.');
  return body.version;
}
export async function ownedReceipt(client,studentId,{reference,orderId}={}){
  const {rows:[row]}=await client.query(`SELECT o.*,s.operation_key FROM student_orders o JOIN student_order_submissions s ON s.order_id=o.id AND s.student_id=o.student_id
    WHERE o.student_id=$1 AND ${reference?'o.public_reference=$2':'o.id=$2'} FOR SHARE OF o`,[studentId,reference||orderId]);
  if(!row)throw new ApiError(404,'ORDER_NOT_FOUND','This receipt is unavailable for the current student.');
  return(await orderSnapshots(client,[row]))[0];
}
export function createStudentOrderRouter({pool,auth,config}){
  const router=express.Router(),origin=trustedOrigins(config,['GET','POST']),student=[origin,auth.loadSession,requireStudent],verified=[origin,auth.loadSession,requireVerifiedStudent];
  const root='/student/orders',operations='/student/order-submissions';
  router.options([root,root+'/:reference',root+'/:reference/cancel',operations+'/:operationKey'],origin);
  router.get(root,...student,async(req,res)=>{
    const {limit,before}=parseOrderPage(req.query,{reference:true});
    const result=await withStudentTransaction(pool,req,false,false,async(client,studentId)=>{
      if(before&&!(await client.query('SELECT id FROM student_orders WHERE student_id=$1 AND public_reference=$2',[studentId,before])).rowCount)throw new ApiError(400,'INVALID_PAGE','This cursor is unavailable for the current student.');
      const {rows}=await client.query(`SELECT o.*,s.operation_key FROM student_orders o JOIN student_order_submissions s ON s.order_id=o.id AND s.student_id=o.student_id
        WHERE o.student_id=$1 AND ($2::text IS NULL OR (o.created_at,o.id)<(SELECT created_at,id FROM student_orders WHERE student_id=$1 AND public_reference=$2))
        ORDER BY o.created_at DESC,o.id DESC LIMIT $3 FOR SHARE OF o`,[studentId,before,limit+1]);
      const page=rows.slice(0,limit);return{source:'backend',studentId,orders:await orderSnapshots(client,page),nextCursor:rows.length>limit?page.at(-1).public_reference:null};
    });res.json(result);
  });
  router.post(root+'/:reference/cancel',...student,csrfProtection,async(req,res)=>{
    if(!req.is('application/json'))throw new ApiError(415,'JSON_REQUIRED','Send application/json.');
    if(!publicOrderReference(req.params.reference)||Object.keys(req.query).length)throw new ApiError(404,'ORDER_NOT_FOUND','Order unavailable for the current student.');const version=parseStudentCancellation(req.body);
    const receipt=await withStudentTransaction(pool,req,false,true,async(client,studentId)=>{
      const {rows:[order]}=await client.query('SELECT id,version,status FROM student_orders WHERE student_id=$1 AND public_reference=$2 FOR UPDATE',[studentId,req.params.reference]);
      if(!order)throw new ApiError(404,'ORDER_NOT_FOUND','Order unavailable for the current student.');
      if(order.status!=='Pending'||order.version!==version)throw new ApiError(409,'ORDER_CONFLICT','This order changed or is no longer Pending. Read its current status before another decision.');
      const {rows:[saved]}=await client.query("UPDATE student_orders SET status='Cancelled',version=version+1 WHERE id=$1 AND student_id=$2 AND version=$3 RETURNING version",[order.id,studentId,version]);
      if(!saved)throw new ApiError(409,'ORDER_CONFLICT','Read the current order status.');
      await client.query("INSERT INTO student_order_status_history(order_id,actor_id,status,previous_status,reason,order_version,recorded_at) VALUES($1,$2,'Cancelled','Pending','',$3,clock_timestamp())",[order.id,studentId,saved.version]);
      return ownedReceipt(client,studentId,{orderId:order.id});
    });res.json({receipt});
  });
  router.post(root,...verified,csrfProtection,async(req,res)=>{
    if(!req.is('application/json'))throw new ApiError(415,'JSON_REQUIRED','Send application/json.');const input=parseOrderSubmission(req.body);
    const receipt=await withStudentTransaction(pool,req,true,true,async(client,studentId,profile)=>{
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[lockKey(studentId,input.operationKey)]);
      const {rows:[previous]}=await client.query('SELECT request_hash,order_id FROM student_order_submissions WHERE student_id=$1 AND operation_key=$2',[studentId,input.operationKey]);
      if(previous){if(previous.request_hash!==input.hash)throw new ApiError(409,'OPERATION_CONFLICT','This operation key already belongs to different submission details. Do not repeat it.');return ownedReceipt(client,studentId,{orderId:previous.order_id});}
      // Serialize all keys for this quote; hold the quote/context/menu locks until COMMIT.
      if(!(await client.query('SELECT id FROM delivery_quotes WHERE id=$1 AND student_id=$2 FOR UPDATE',[input.quoteId,studentId])).rowCount)throw new ApiError(404,'QUOTE_NOT_FOUND','Quote unavailable for this student.');
      if((await client.query('SELECT id FROM student_orders WHERE quote_id=$1',[input.quoteId])).rowCount)throw new ApiError(409,'QUOTE_USED','This quote already created an order through another operation. No second order was created.');
      const quote=await readQuote(client,input.quoteId,studentId,profile);
      if(quote.status!=='valid')throw new ApiError(409,'QUOTE_INVALID','The quote expired or changed. Request a new quote and review its total before another submission.');
      const totals=quoteTotals(quote.items,quote.deliveryFeeMinor);if(totals.subtotalMinor!==quote.subtotalMinor||totals.totalMinor!==quote.totalMinor)throw new ApiError(409,'QUOTE_INVALID','Quote snapshot is inconsistent. Request and review a new quote.');
      const {rows:[order]}=await client.query(`INSERT INTO student_orders(quote_id,student_id,restaurant_id,campus_id,dropoff_id,restaurant_name,dropoff_name,recipient_name,contact_phone,handoff_instructions,subtotal_minor,fee_minor,total_minor)
        SELECT id,student_id,restaurant_id,campus_id,dropoff_id,restaurant_name,dropoff_name,$3,$4,$5,subtotal_minor,fee_minor,total_minor FROM delivery_quotes
        WHERE id=$1 AND student_id=$2 AND expires_at>clock_timestamp() RETURNING id,created_at`,[input.quoteId,studentId,input.delivery.recipientName,input.delivery.contactPhone,input.delivery.handoffInstructions]);
      if(!order)throw new ApiError(409,'QUOTE_INVALID','Quote expired while validation waited. Request and review a new quote.');
      await client.query(`INSERT INTO student_order_items(order_id,item_id,name,image_url,quantity,unit_price_minor,line_total_minor)
        SELECT $1,q.item_id,q.name,m.image_url,q.quantity,q.unit_price_minor,q.quantity*q.unit_price_minor::bigint FROM delivery_quote_items q JOIN restaurant_menu_items m ON m.id=q.item_id WHERE q.quote_id=$2`,[order.id,input.quoteId]);
      await client.query("INSERT INTO student_order_status_history(order_id,actor_id,status,recorded_at) VALUES ($1,$2,'Pending',$3)",[order.id,studentId,order.created_at]);
      await client.query('INSERT INTO student_order_submissions(student_id,operation_key,request_hash,order_id) VALUES ($1,$2,$3,$4)',[studentId,input.operationKey,input.hash,order.id]);
      return ownedReceipt(client,studentId,{orderId:order.id});
    });res.json({receipt});
  });
  router.get(operations+'/:operationKey',...student,async(req,res)=>{
    if(!uuid(req.params.operationKey)||Object.keys(req.query).length)throw new ApiError(400,'INVALID_OPERATION','Use a valid operation reference only.');
    const result=await withStudentTransaction(pool,req,false,false,async(client,studentId)=>{
      const {rows:[lock]}=await client.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',[lockKey(studentId,req.params.operationKey.toLowerCase())]);
      if(!lock.acquired)return{state:'processing',operationKey:req.params.operationKey.toLowerCase()};
      const {rows:[operation]}=await client.query('SELECT order_id FROM student_order_submissions WHERE student_id=$1 AND operation_key=$2',[studentId,req.params.operationKey]);
      return operation?{state:'confirmed',operationKey:req.params.operationKey.toLowerCase(),receipt:await ownedReceipt(client,studentId,{orderId:operation.order_id})}:{state:'unresolved',operationKey:req.params.operationKey.toLowerCase()};
    });res.json(result);
  });
  router.get(root+'/:reference',...student,async(req,res)=>{
    if(!publicOrderReference(req.params.reference)||Object.keys(req.query).length)throw new ApiError(404,'ORDER_NOT_FOUND','Receipt unavailable.');
    res.json({receipt:await withStudentTransaction(pool,req,false,false,(client,id)=>ownedReceipt(client,id,{reference:req.params.reference}))});
  });return router;
}
