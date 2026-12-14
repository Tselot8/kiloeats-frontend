import { Link } from 'react-router-dom';
import RestaurantAccess from './admin/RestaurantAccess.jsx';
import './admin/adminReview.css';
const AdminPage=({controller,owner,section='students'})=><section className="admin-review-page">
  <nav className="admin-section-nav" aria-label="Admin review sections"><Link to="/admin?section=students" aria-current={section==='students'?'page':undefined}>Student verification</Link><Link to="/admin?section=restaurants" aria-current={section==='restaurants'?'page':undefined}>Restaurant access</Link></nav>
  {!controller||section!=='restaurants'?<section className="route-message"><h2>Admin review unavailable</h2><p>Student verification reviews, evidence handling and submission are not connected. Synthetic student reviews remain available only in the isolated harness.</p><p>Restaurant access reviews are available separately for current admins.</p></section>:<RestaurantAccess controller={controller} owner={owner}/>}
</section>;
AdminPage.propTypes={controller:()=>null,owner:()=>null,section:()=>null};
export default AdminPage;
