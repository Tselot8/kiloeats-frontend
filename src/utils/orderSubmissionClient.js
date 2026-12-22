import { restaurantUuid } from './restaurantProfileClient.js';
import { validOrderSnapshot } from './orderSnapshot.js';
import { validateOrderDelivery,publicOrderReference } from '../../shared/orderSubmission.js';
export class OrderSubmissionError extends Error{
  constructor(code,{status=0,uncertain=false}={}){super('Order outcome could not be confirmed.');this.code=code;this.status=status;this.uncertain=uncertain;}
}
const malformed=()=>new OrderSubmissionError('MALFORMED_RESPONSE');
export function parseOwnedReceipt(data,studentId,expected={}){
 const r=data?.receipt;
 if(!validOrderSnapshot(r)||r.studentId!==studentId||!restaurantUuid(r.studentId)||!restaurantUuid(r.quoteId)||!restaurantUuid(r.operationKey)||expected.quoteId&&r.quoteId!==expected.quoteId||expected.operationKey&&r.operationKey!==expected.operationKey||expected.reference&&r.reference!==expected.reference)throw malformed();return r;
}
export function createOrderSubmissionClient({fetcher=(...args)=>fetch(...args),timeoutMs=10000}={}){
  let writing=false;
  async function request(url,{body,signal,csrf}={}){
    const mutation=body!==undefined,controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,timeoutMs);
    try{
      const r=await fetcher(url,{method:mutation?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,headers:{Accept:'application/json',...(mutation?{'Content-Type':'application/json','X-CSRF-Token':csrf}:{})},...(mutation?{body:JSON.stringify(body)}:{})});
      if(!r.ok){let code='HTTP_ERROR';try{const data=await r.json();if(/^[A-Z_]{1,60}$/.test(data?.error?.code))code=data.error.code;}catch{/* Do not expose arbitrary response text. */}throw new OrderSubmissionError(code,{status:r.status,uncertain:mutation&&r.status>=500});}
      if(r.status!==200||!/^application\/json(?:;|$)/i.test(r.headers.get('content-type')||''))throw new OrderSubmissionError('MALFORMED_RESPONSE',{uncertain:mutation});
      try{return await r.json();}catch{throw new OrderSubmissionError('MALFORMED_RESPONSE',{uncertain:mutation});}
    }catch(error){if(error instanceof OrderSubmissionError)throw error;throw new OrderSubmissionError(controller.signal.aborted?'ABORTED':'NETWORK_ERROR',{uncertain:mutation});}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  return Object.freeze({
    async submit({quoteId,operationKey,delivery},studentId,{signal}={}){
      if(writing)throw new OrderSubmissionError('BUSY');const normalized=validateOrderDelivery(delivery);if(!restaurantUuid(quoteId)||!restaurantUuid(operationKey)||!restaurantUuid(studentId)||Object.keys(normalized.errors).length)throw new OrderSubmissionError('INVALID_ORDER');writing=true;
      try{const proof=await request('/auth/csrf',{signal});if(typeof proof?.csrfToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken))throw malformed();const data=await request('/api/student/orders',{body:{source:'backend',quoteId,operationKey,delivery:normalized.delivery},csrf:proof.csrfToken,signal});try{const receipt=parseOwnedReceipt(data,studentId,{quoteId,operationKey});if(JSON.stringify(validateOrderDelivery(receipt.delivery).delivery)!==JSON.stringify(normalized.delivery))throw malformed();return receipt;}catch{throw new OrderSubmissionError('MALFORMED_RESPONSE',{uncertain:true});}}
      finally{writing=false;}
    },
    async reconcile(record,studentId,{signal}={}){
      if(record?.studentId!==studentId||!restaurantUuid(record.operationKey))throw new OrderSubmissionError('INVALID_OPERATION');const data=await request(`/api/student/order-submissions/${record.operationKey}`,{signal});if(!['confirmed','unresolved','processing'].includes(data?.state)||data.operationKey!==record.operationKey)throw malformed();
      return data.state==='confirmed'?{state:'confirmed',receipt:parseOwnedReceipt({receipt:data.receipt},studentId,record)}:{state:data.state};
    },
    async receipt(reference,studentId,{signal}={}){if(!publicOrderReference(reference))throw new OrderSubmissionError('ORDER_NOT_FOUND',{status:404});return parseOwnedReceipt(await request(`/api/student/orders/${reference}`,{signal}),studentId,{reference});},
  });
}
export const ORDER_SUBMISSION_CLIENT=createOrderSubmissionClient();
export const ownedReceiptPath=reference=>publicOrderReference(reference)?`/checkout/receipt/${reference}`:'/checkout/recovery';
export const orderSubmissionFailure=error=>error?.uncertain?'The outcome is uncertain. Do not submit another order. Keep this operation reference and use the read-only result check.'
  :error?.code==='QUOTE_INVALID'?'The quote expired or changed. Your cart and input are kept. Request a new quote and review the total before submitting again.'
    :error?.code==='QUOTE_USED'?'This quote already created an order through another operation. No second order was created. Your cart and input are kept; check the earlier receipt before considering a new quote.'
      :error?.code==='OPERATION_CONFLICT'?'This operation reference belongs to different submission details. Check its result; no new order was confirmed.'
        :error?.status===401||error?.status===403?'Current session, verification or CSRF permission was denied. No request was automatically repeated.'
          :error?.status===400?'The order details were rejected. Your cart and input are kept; check the required fields.'
            :'The order service is unavailable or returned malformed data. Your cart and input are kept. No write was automatically repeated.';
