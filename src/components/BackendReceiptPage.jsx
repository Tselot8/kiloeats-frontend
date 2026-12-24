import { useEffect,useState } from 'react';
import { Link,useNavigate,useParams } from 'react-router-dom';
import { useIdentity } from '../context/IdentityContext.js';
import { useBackendOrder } from '../context/BackendOrderContext.js';
import { ownedReceiptPath,orderSubmissionFailure } from '../utils/orderSubmissionClient.js';
import PersistentOrderReceipt from './PersistentOrderReceipt.jsx';
import { studentOrderPath } from '../utils/studentOrdersClient.js';
const BackendReceiptPage=()=>{
  const {reference}=useParams(),navigate=useNavigate(),{identity,isolated,reload}=useIdentity(),{controller,state,client}=useBackendOrder();
  const owner=identity.user?.id,[read,setRead]=useState({phase:'loading',receipt:null,error:'',owner:null}),[revision,setRevision]=useState(0);
  useEffect(()=>{
    if(isolated||!reference)return;const abort=new AbortController();setRead({phase:'loading',receipt:null,error:'',owner});
    client.receipt(reference,owner,{signal:abort.signal}).then(receipt=>{if(!abort.signal.aborted){setRead({phase:'ready',receipt,error:'',owner});controller.adoptReceipt(receipt,owner);}}).catch(error=>{if(!abort.signal.aborted){setRead({phase:'error',receipt:null,error:error.status===404?'This receipt is unavailable for this student. Check the reference or use order recovery.':orderSubmissionFailure(error),owner});if([401,403].includes(error.status))void reload();}});return()=>abort.abort();
  },[reference,owner,revision,client,controller,isolated,reload]);
  useEffect(()=>{if(!reference&&state.owner===owner&&state.phase==='confirmed')navigate(ownedReceiptPath(state.receipt.reference),{replace:true});},[reference,state,owner,navigate]);
  useEffect(()=>{if(reference&&read.phase==='ready'&&state.cartNote&&state.receipt?.reference===reference)controller.acknowledge(owner);},[reference,read.phase,state,owner,controller]);
  if(isolated)return <section className="menu-state"><h2>Backend receipt unavailable in the demo</h2><Link to="/cart">Return to demo cart</Link></section>;
  const receipt=read.owner===owner?read.receipt:null;
  return <section className="student-page checkout-page" aria-labelledby="backend-receipt-title"><div className="page-header"><div><p className="auth-eyebrow">Student order · Cash on delivery</p><h2 id="backend-receipt-title">{reference?'Order receipt':'Recover order result'}</h2></div><Link to="/cart">Return to cart</Link></div>
    {!reference?<div className="checkout-panel"><p>Only a read-only result check is available here. An uncertain request is never automatically submitted again.</p>{state.record?<><p>Operation reference: <span className="order-reference">{state.record.operationKey}</span></p><button disabled={state.phase==='checking'} onClick={()=>controller.reconcile(owner)}>{state.phase==='checking'?'Checking order result…':'Check order result'}</button></>:<p>No saved operation reference is available. Open your owned receipt link if you have it. Delivery details are never saved in browser storage.</p>}{state.error&&<p role="alert">{state.error}</p>}</div>:<>
      {read.phase==='loading'&&<p role="status">Loading private receipt…</p>}{read.error&&<div className="menu-feedback menu-feedback-error" role="alert"><p>{read.error}</p><button onClick={()=>setRevision(value=>value+1)}>Retry receipt</button><p><Link to="/checkout/recovery">Recover order result</Link></p></div>}
      {receipt&&<>{state.receipt?.reference===reference&&state.acknowledgementFailed&&<div className="menu-feedback" role="alert"><p>{state.error}</p><button className="button-secondary" onClick={()=>controller.acknowledge(owner,true)}>Retry recovery-reference cleanup</button></div>}<div className="menu-feedback" role="status"><strong>Order confirmed · {receipt.status}</strong><p>No payment collection is recorded by this app. The restaurant delivers and collects cash on delivery in ETB. Ready means prepared. Delivered records a staff-confirmed handoff and does not mean cash was collected.</p>{state.receipt?.reference===reference&&state.cartNote&&<p>{state.cartNote}</p>}</div><PersistentOrderReceipt receipt={receipt}><div className="container1"><Link className="button-link" to={studentOrderPath(receipt.reference)}>View your order</Link><Link className="button-link button-secondary" to="/student/orders">All your orders</Link><Link className="button-link button-secondary" to="/browse" onClick={()=>controller.startNew(owner)}>Continue browsing</Link></div></PersistentOrderReceipt></>}
    </>}
  </section>;
};
export default BackendReceiptPage;
