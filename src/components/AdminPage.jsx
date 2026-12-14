import { Link } from 'react-router-dom';
import RestaurantAccess from './admin/RestaurantAccess.jsx';
import VerificationWorkspace from './VerificationWorkspace.jsx';
import './admin/adminReview.css';
const AdminPage=({controller,studentController,owner,section='students'})=><section className="admin-review-page">
  <nav className="admin-section-nav" aria-label="Admin review sections"><Link to="/admin?section=students" aria-current={section==='students'?'page':undefined}>Student verification</Link><Link to="/admin?section=restaurants" aria-current={section==='restaurants'?'page':undefined}>Restaurant access</Link></nav>
  {section==='students'&&studentController?<VerificationWorkspace controller={studentController} owner={owner} admin/>:section==='restaurants'&&controller?<RestaurantAccess controller={controller} owner={owner}/>:<section className="route-message"><h2>Admin review unavailable</h2><p>This isolated workspace requires its own synthetic review adapter. No backend operations are started.</p></section>}
</section>;
AdminPage.propTypes={controller:()=>null,studentController:()=>null,owner:()=>null,section:()=>null};
export default AdminPage;
