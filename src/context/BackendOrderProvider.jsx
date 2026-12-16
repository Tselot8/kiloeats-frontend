import { useEffect,useMemo,useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { BackendOrderContext } from './BackendOrderContext.js';
import { useIdentity } from './IdentityContext.js';
import { useCart } from './CartContext.js';
import { createOrderSubmissionState } from '../utils/orderSubmissionState.js';
import { ORDER_SUBMISSION_CLIENT } from '../utils/orderSubmissionClient.js';
const BackendOrderProvider=({children})=>{
  const {identity,isolated,reload}=useIdentity(),cart=useCart();
  const controller=useMemo(()=>createOrderSubmissionState(ORDER_SUBMISSION_CLIENT,{onAccessError:reload}),[reload]);
  const state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
  useEffect(()=>{if(!isolated)controller.identify(identity);},[controller,identity,isolated]);
  useEffect(()=>()=>controller.dispose(),[controller]);
  useEffect(()=>{
    if(isolated||identity.status!=='ready'||identity.user?.id!==state.owner||state.phase!=='confirmed'||state.cartNote||cart.busy||cart.pending)return;
    const result=cart.clearBackendSubmittedCart(state.record?.cartVersion);controller.cartHandled(result.message);
  },[isolated,identity,state,cart,controller]);
  return <BackendOrderContext.Provider value={{controller,state,client:ORDER_SUBMISSION_CLIENT}}>{!isolated&&identity.status==='ready'&&identity.user?.id===state.owner&&['uncertain','checking','recovery-error'].includes(state.phase)&&<div className="layout-container menu-feedback" role="status">An order operation needs a read-only result check. <Link to="/checkout/recovery">Recover order result</Link>. Do not submit another order.</div>}{children}</BackendOrderContext.Provider>;
};
BackendOrderProvider.propTypes={children:()=>null};
export default BackendOrderProvider;
