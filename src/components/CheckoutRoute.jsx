import { useIdentity } from '../context/IdentityContext.js';
import AccessGate from './AccessGate.jsx';
import CheckoutPage from './CheckoutPage.jsx';
import DeliveryQuotePage from './DeliveryQuotePage.jsx';
const CheckoutRoute=()=>{const {isolated}=useIdentity();return <AccessGate area="checkout" operation={isolated?undefined:'delivery-quote'}>{isolated?<CheckoutPage/>:<DeliveryQuotePage/>}</AccessGate>;};
export default CheckoutRoute;
