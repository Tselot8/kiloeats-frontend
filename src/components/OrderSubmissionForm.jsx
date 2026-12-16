import { useEffect,useState } from 'react';
import { useIdentity } from '../context/IdentityContext.js';
import { useBackendOrder } from '../context/BackendOrderContext.js';
import { validateOrderDelivery } from '../../shared/orderSubmission.js';
const OrderSubmissionForm=({quote,cartVersion,reviewed,valid,onBusy})=>{
  const {identity}=useIdentity(),{state,controller}=useBackendOrder(),[attempted,setAttempted]=useState(false),owner=identity.user.id;
  const busy=state.phase==='submitting',errors=validateOrderDelivery(state.delivery).errors;
  useEffect(()=>{onBusy(busy);return()=>onBusy(false);},[onBusy,busy]);
  useEffect(()=>{if(state.phase==='confirmed'&&state.acknowledged)controller.startNew(owner);},[state.phase,state.acknowledged,controller,owner]);
  const blocked=!valid||!reviewed||busy||state.invalidQuoteId===quote.id||Boolean(state.record);
  return <form className="menu-form" noValidate aria-labelledby="order-delivery-title" onSubmit={event=>{event.preventDefault();setAttempted(true);if(!blocked&&!Object.keys(errors).length)void controller.submit({quote,cartVersion,reviewed},identity);else if(!blocked)event.currentTarget.querySelector(`#order-${Object.keys(errors)[0]}`)?.focus();}}><h3 id="order-delivery-title">Recipient and handoff</h3><p className="menu-helper">Delivery details stay in memory until submission and are then stored on your private receipt. They are never stored in your browser.</p>
    {[['recipientName','Recipient name','text','name',120],['contactPhone','Contact phone','tel','tel',40],['handoffInstructions','Handoff instructions (optional)','textarea','off',500]].map(([field,label,type,autoComplete,maxLength])=><div className="menu-form-field" key={field}><label htmlFor={`order-${field}`}>{label}{field!=='handoffInstructions'?' (required)':''}</label>{type==='textarea'?<textarea id={`order-${field}`} autoComplete={autoComplete} maxLength={maxLength} value={state.delivery[field]} disabled={busy} onChange={event=>controller.edit({[field]:event.target.value},owner)} aria-invalid={attempted&&Boolean(errors[field])} aria-describedby={attempted&&errors[field]?`order-${field}-error`:undefined}/>:<input id={`order-${field}`} type={type} autoComplete={autoComplete} maxLength={maxLength} required value={state.delivery[field]} disabled={busy} onChange={event=>controller.edit({[field]:event.target.value},owner)} aria-invalid={attempted&&Boolean(errors[field])} aria-describedby={attempted&&errors[field]?`order-${field}-error`:undefined}/>} {attempted&&errors[field]&&<p className="field-error" id={`order-${field}-error`}>{errors[field]}</p>}</div>)}
    {state.error&&<p role="alert">{state.error}</p>}{state.invalidQuoteId===quote.id&&<p role="alert">Request and review a new quote before another submission.</p>}<button type="submit" disabled={blocked}>{busy?'Submitting order…':'Place order · Cash on delivery'}</button><p className="menu-helper">Submit once after reviewing the quoted total. Payment is collected by the restaurant on delivery, not now.</p>
  </form>;
};
OrderSubmissionForm.propTypes={quote:()=>null,cartVersion:()=>null,reviewed:()=>null,valid:()=>null,onBusy:()=>null};
export default OrderSubmissionForm;
