import { restaurantUuid } from './restaurantProfileClient.js';
import { findCampus } from './studentBrowsing.js';
import { cartTotals } from './cart.js';
export class DeliveryQuoteError extends Error {
  constructor(code,{status=0,uncertain=false}={}){super('Delivery quotation could not be confirmed.');this.code=code;this.status=status;this.uncertain=uncertain;}
}
const bad=()=>new DeliveryQuoteError('MALFORMED_RESPONSE');
const version=n=>Number.isInteger(n)&&n>0;
const money=n=>Number.isSafeInteger(n)&&n>=0;
const label=s=>typeof s==='string'&&s.trim().length>0&&[...s].length<=500;
const reasons=['EXPIRED','VERIFICATION_CHANGED','RESTAURANT_CHANGED','COVERAGE_CHANGED','DESTINATION_CHANGED','DELIVERY_CHANGED','CATALOG_CHANGED'];
export function deliveryCartBinding(cart,studentId){
  if(!restaurantUuid(studentId)||cart?.source!=='backend'||cart.schemaVersion!==2||!restaurantUuid(cart.restaurantId)||!findCampus(cart.campusId)||!Array.isArray(cart.items)||!cart.items.length||cart.items.length>50
    ||cart.items.some(row=>!restaurantUuid(row.itemId)||!Number.isSafeInteger(row.quantity)||row.quantity<1||!money(row.unitPriceMinor))||new Set(cart.items.map(row=>row.itemId)).size!==cart.items.length)throw new DeliveryQuoteError('INVALID_BACKEND_CART');
  cartTotals(cart);return JSON.stringify([studentId,cart.restaurantId,cart.campusId,cart.items.map(row=>[row.itemId,row.quantity,row.unitPriceMinor]).sort((a,b)=>a[0].localeCompare(b[0]))]);
}
export function parseDeliveryQuote(data,{studentId,cart,dropoffId,id}={}){
  const q=data?.quote;
  if(!q||q.source!=='backend'||q.schemaVersion!==1||!restaurantUuid(q.id)||id&&q.id!==id||q.studentId!==studentId||q.restaurantId!==cart.restaurantId||q.campusId!==cart.campusId||!label(q.restaurantName)
    ||q.dropoff?.id!==dropoffId||!restaurantUuid(q.dropoff.id)||!label(q.dropoff.name)||!version(q.dropoff.version)||!version(q.configurationVersion)
    ||!Array.isArray(q.items)||q.items.length!==cart.items.length||!['valid','changed','expired'].includes(q.status)||!Array.isArray(q.invalidReasons)||q.invalidReasons.some(s=>!reasons.includes(s))
    ||new Set(q.invalidReasons).size!==q.invalidReasons.length||(q.status==='valid')!==(q.invalidReasons.length===0)||q.status==='expired'&&!q.invalidReasons.includes('EXPIRED')
    ||q.currency!=='ETB'||q.paymentMethod!=='cash-on-delivery'||!Number.isFinite(Date.parse(q.createdAt))||!Number.isFinite(Date.parse(q.expiresAt))||Date.parse(q.expiresAt)<=Date.parse(q.createdAt)
    ||!money(q.subtotalMinor)||!money(q.deliveryFeeMinor)||q.deliveryFeeMinor>=10000||!money(q.totalMinor))throw bad();
  let subtotal=0n;const ids=new Set();
  for(const row of q.items){const original=cart.items.find(item=>item.itemId===row.itemId);if(!original||ids.has(row.itemId)||!label(row.name)||row.quantity!==original.quantity||!money(row.unitPriceMinor)||!version(row.version))throw bad();ids.add(row.itemId);subtotal+=BigInt(row.quantity)*BigInt(row.unitPriceMinor);}
  if(subtotal!==BigInt(q.subtotalMinor)||subtotal+BigInt(q.deliveryFeeMinor)!==BigInt(q.totalMinor))throw bad();return q;
}
export function createDeliveryQuoteClient({fetcher=(...args)=>fetch(...args),timeoutMs=10000}={}){
  let writing=false;
  async function request(url,{signal,payload,csrf}={}){
    const mutation=payload!==undefined,controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,timeoutMs);
    try{
      const response=await fetcher(url,{method:mutation?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,headers:{Accept:'application/json',...(mutation?{'Content-Type':'application/json','X-CSRF-Token':csrf}:{})},...(mutation?{body:JSON.stringify(payload)}:{})});
      if(!response.ok){let code='HTTP_ERROR';try{const data=await response.json();if(/^[A-Z_]{1,60}$/.test(data?.error?.code))code=data.error.code;}catch{/* Never display raw driver/service text. */}throw new DeliveryQuoteError(code,{status:response.status,uncertain:mutation&&response.status>=500});}
      if(response.status!==200||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw new DeliveryQuoteError('MALFORMED_RESPONSE',{uncertain:mutation});
      try{return await response.json();}catch{throw new DeliveryQuoteError('MALFORMED_RESPONSE',{uncertain:mutation});}
    }catch(error){if(error instanceof DeliveryQuoteError)throw error;throw new DeliveryQuoteError(controller.signal.aborted?'ABORTED':'NETWORK_ERROR',{uncertain:mutation});}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  return Object.freeze({
    async destinations(cart,studentId,{signal}={}){
      deliveryCartBinding(cart,studentId);const data=await request(`/api/student/delivery/destinations?restaurantId=${encodeURIComponent(cart.restaurantId)}&campusId=${encodeURIComponent(cart.campusId)}`,{signal});
      if(data?.source!=='backend'||data.restaurantId!==cart.restaurantId||data.campusId!==cart.campusId||!Array.isArray(data.destinations)||new Set(data.destinations.map(row=>row?.id)).size!==data.destinations.length
        ||data.destinations.some(row=>!restaurantUuid(row?.id)||!label(row.name)||row.campusId!==cart.campusId||!version(row.version)||!version(row.configurationVersion)))throw bad();return data.destinations;
    },
    async create(cart,studentId,dropoffId,{signal}={}){
      deliveryCartBinding(cart,studentId);if(!restaurantUuid(dropoffId))throw new DeliveryQuoteError('INVALID_DESTINATION');if(writing)throw new DeliveryQuoteError('BUSY');writing=true;
      try{
        const proof=await request('/auth/csrf',{signal});if(typeof proof?.csrfToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken))throw bad();
        const payload={source:'backend',schemaVersion:2,restaurantId:cart.restaurantId,campusId:cart.campusId,dropoffId,items:cart.items.map(({itemId,quantity})=>({itemId,quantity}))};
        const data=await request('/api/student/delivery/quotes',{signal,payload,csrf:proof.csrfToken});
        try{return parseDeliveryQuote(data,{cart,studentId,dropoffId});}catch{throw new DeliveryQuoteError('MALFORMED_RESPONSE',{uncertain:true});}
      }finally{writing=false;}
    },
    async read(id,cart,studentId,dropoffId,{signal}={}){
      deliveryCartBinding(cart,studentId);if(!restaurantUuid(id))throw new DeliveryQuoteError('INVALID_QUOTE');return parseDeliveryQuote(await request(`/api/student/delivery/quotes/${id}`,{signal}),{id,cart,studentId,dropoffId});
    },
  });
}
export const DELIVERY_QUOTE_CLIENT=createDeliveryQuoteClient();
export const deliveryQuoteValid=(quote,now=Date.now())=>quote?.status==='valid'&&Date.parse(quote.expiresAt)>now;
export const deliveryQuoteFailure=error=>error?.uncertain?'The quote request outcome is uncertain. No request was repeated and no order was created. You may deliberately request a new quote; it does not place an order.'
  :error?.status===401?'Your session expired. Check your identity before requesting another quote.'
    :error?.status===403?'Current student verification or CSRF permission was denied. No quote request was repeated.'
      :error?.code==='DESTINATION_UNAVAILABLE'?'That destination no longer has active delivery configuration. Refresh destinations; no free delivery was assumed.'
        :error?.code==='CATALOG_CHANGED'?'Some food changed or became unavailable. Recheck your cart before requesting another quote.'
          :error?.status===409||error?.status===404?'The restaurant, coverage, destination or quote is no longer available. Recheck your cart and destinations.'
            :'The quotation service is unavailable or returned malformed data. Your cart is kept. Retry only when you choose.';
