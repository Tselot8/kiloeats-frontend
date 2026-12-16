import { useIdentity } from '../context/IdentityContext.js';
import AccessGate from './AccessGate.jsx';
import CheckoutPage from './CheckoutPage.jsx';
import DeliveryQuotePage from './DeliveryQuotePage.jsx';
import { Navigate } from 'react-router-dom';
import { useBackendOrder } from '../context/BackendOrderContext.js';
import { ownedReceiptPath } from '../utils/orderSubmissionClient.js';
const CheckoutRoute=()=>{const {isolated,identity}=useIdentity(),{state}=useBackendOrder();if(!isolated&&identity.status==='ready'&&identity.role==='student'&&state.owner===identity.user.id){if(['uncertain','checking','recovery-error'].includes(state.phase))return <Navigate to="/checkout/recovery" replace/>;if(state.phase==='confirmed'&&!state.acknowledged)return <Navigate to={ownedReceiptPath(state.receipt.reference)} replace/>;}return <AccessGate area="checkout" operation={isolated?undefined:'delivery-quote'}>{isolated?<CheckoutPage/>:<DeliveryQuotePage/>}</AccessGate>;};
export default CheckoutRoute;
