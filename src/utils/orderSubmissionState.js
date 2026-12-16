import { restaurantUuid } from './restaurantProfileClient.js';
import { deliveryQuoteValid } from './deliveryQuotes.js';
import { orderSubmissionFailure,OrderSubmissionError } from './orderSubmissionClient.js';
import { validateOrderDelivery } from '../../shared/orderSubmission.js';
export const orderRecoveryKey=id=>`kiloeats.order-recovery.v1:${id}`;
export function parseOrderRecovery(raw,studentId){
  if(raw===null)return null;const r=JSON.parse(raw);if(!r||r.schemaVersion!==1||r.studentId!==studentId||Object.keys(r).some(key=>!['schemaVersion','studentId','operationKey','quoteId','cartVersion'].includes(key))||!['studentId','operationKey','quoteId','cartVersion'].every(key=>restaurantUuid(r[key])))throw new Error('Invalid recovery identifiers');return r;
}
const initial=()=>({owner:null,phase:'idle',delivery:{recipientName:'',contactPhone:'',handoffInstructions:''},record:null,receipt:null,error:'',cartNote:'',acknowledged:false,acknowledgementFailed:false,invalidQuoteId:null});
export function createOrderSubmissionState(client,{getStorage=()=>sessionStorage,onAccessError=()=>{},newKey=()=>globalThis.crypto.randomUUID()}={}){
  let state=initial(),paused=true,generation=0,request=null;const listeners=new Set();
  const set=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());};
  const active=id=>!paused&&state.owner===id&&id;
  const reset=()=>{generation++;request?.abort();state=initial();};
  const notify=error=>{if([401,403].includes(error?.status))void onAccessError();};
  const api={subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
    identify(identity){if(identity?.status!=='ready'){paused=true;return;}const owner=identity.role==='student'?identity.user?.id:null;paused=!owner;if(owner===state.owner)return;reset();set({owner});if(owner){try{const record=parseOrderRecovery(getStorage().getItem(orderRecoveryKey(owner)),owner);if(record)set({record,phase:'uncertain',error:'A saved order operation needs a read-only result check. No recipient details were stored in the browser.'});}catch{set({phase:'recovery-error',error:'The saved recovery reference could not be read safely. Order submission is blocked; no request was sent.'});}}},
    edit(patch,owner){if(active(owner)&&!['submitting','uncertain','checking','recovery-error'].includes(state.phase))set({delivery:{...state.delivery,...patch},error:''});},
    async submit({quote,cartVersion,reviewed},identity){
      const owner=identity?.user?.id;if(!active(owner)||identity?.role!=='student'||identity.verification?.status!=='verified'||['submitting','uncertain','checking','recovery-error'].includes(state.phase)||state.record||quote?.source!=='backend'||state.invalidQuoteId===quote.id||quote.studentId!==owner||!deliveryQuoteValid(quote)||!reviewed||!restaurantUuid(cartVersion)||Object.keys(validateOrderDelivery(state.delivery).errors).length)return;
      let operationKey;try{operationKey=newKey();if(!restaurantUuid(operationKey))throw new Error();}catch{set({error:'A secure operation reference could not be created. No order request was sent. Use a supported secure browser context.'});return;}
      const record={schemaVersion:1,studentId:owner,operationKey,quoteId:quote.id,cartVersion};
      try{getStorage().setItem(orderRecoveryKey(owner),JSON.stringify(record));}catch{set({error:'Recovery identifiers could not be saved. No order request was sent. Your input and cart are kept.'});return;}
      const gen=generation,current=new AbortController();request=current;set({phase:'submitting',record,error:'',receipt:null,cartNote:''});
      try{const receipt=await client.submit({...record,delivery:structuredClone(state.delivery)},owner,{signal:current.signal});if(current.signal.aborted||generation!==gen)return;
        const lines=rows=>rows.map(({itemId,name,quantity,unitPriceMinor})=>({itemId,name,quantity,unitPriceMinor})).sort((a,b)=>a.itemId.localeCompare(b.itemId));
        if(receipt.restaurantId!==quote.restaurantId||receipt.campusId!==quote.campusId||receipt.dropoff?.id!==quote.dropoff.id||receipt.totalMinor!==quote.totalMinor||receipt.subtotalMinor!==quote.subtotalMinor||receipt.deliveryFeeMinor!==quote.deliveryFeeMinor||JSON.stringify(lines(receipt.items))!==JSON.stringify(lines(quote.items)))throw new OrderSubmissionError('MALFORMED_RESPONSE',{uncertain:true});
        set({phase:'confirmed',receipt,delivery:initial().delivery,error:''});}
      catch(error){if(current.signal.aborted||generation!==gen)return;const uncertain=error?.uncertain===true||error?.code==='OPERATION_CONFLICT';if(!uncertain){try{getStorage().removeItem(orderRecoveryKey(owner));}catch{set({phase:'uncertain',error:'The request was rejected, but its recovery reference could not be cleared. Check the read-only result before another attempt.'});notify(error);return;}}
        set({phase:uncertain?'uncertain':'failed',record:uncertain?record:null,error:orderSubmissionFailure(error),...(['QUOTE_INVALID','QUOTE_USED'].includes(error.code)?{invalidQuoteId:quote.id}:{})});notify(error);}
    },
    async reconcile(owner){if(!active(owner)||!state.record||['submitting','checking'].includes(state.phase))return;const gen=generation,current=new AbortController();request=current;set({phase:'checking',error:''});
      try{const result=await client.reconcile(state.record,owner,{signal:current.signal});if(current.signal.aborted||generation!==gen)return;if(result.state==='confirmed')set({phase:'confirmed',receipt:result.receipt,delivery:initial().delivery,error:''});else set({phase:'uncertain',error:result.state==='processing'?'This operation is still processing. Check again; do not submit another order.':'No committed result is recorded yet. This does not prove the request failed. Keep this reference and check again; do not repeat the write.'});}
      catch(error){if(current.signal.aborted||generation!==gen)return;set({phase:'uncertain',error:orderSubmissionFailure(error)});notify(error);}},
    adoptReceipt(receipt,owner){if(!active(owner)||state.phase==='submitting'||!state.record||receipt.studentId!==owner||receipt.quoteId!==state.record.quoteId||receipt.operationKey!==state.record.operationKey)return;set({phase:'confirmed',receipt,delivery:initial().delivery,error:''});},
    cartHandled(message){set({cartNote:message});},
    acknowledge(owner,retry=false){if(!active(owner)||state.phase!=='confirmed'||state.acknowledged||state.acknowledgementFailed&&!retry)return;try{getStorage().removeItem(orderRecoveryKey(owner));set({acknowledged:true,acknowledgementFailed:false,error:''});}catch{set({acknowledgementFailed:true,error:'Order confirmed. Its non-sensitive recovery reference could not be cleared from session storage. No order is being repeated.'});}},
    startNew(owner){if(active(owner)&&state.phase==='confirmed'){try{getStorage().removeItem(orderRecoveryKey(owner));}catch{api.acknowledge(owner,true);return;}set({phase:'idle',record:null,receipt:null,error:'',cartNote:'',acknowledged:false,acknowledgementFailed:false,invalidQuoteId:null});}},
    dispose(){reset();listeners.clear();},
  };return api;
}
