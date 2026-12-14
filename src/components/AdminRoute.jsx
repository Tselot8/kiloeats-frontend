import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useIdentity } from '../context/IdentityContext.js';
import { ADMIN_RESTAURANT_CLIENT } from '../utils/adminRestaurantClient.js';
import { createAdminRestaurantState, adminOwnerKey } from '../utils/adminRestaurantState.js';
import AccessGate from './AccessGate.jsx';
import AdminPage from './AdminPage.jsx';
const AdminRoute=({Workspace=AdminPage})=>{
  const {identity,reload,isolated}=useIdentity();const [params]=useSearchParams();const section=params.get('section')==='restaurants'?'restaurants':'students';
  const controller=useMemo(()=>createAdminRestaurantState(ADMIN_RESTAURANT_CLIENT,{onAccessError:reload}),[reload]);
  useEffect(()=>{if(!isolated)controller.identify(identity);},[controller,identity,isolated]);
  useEffect(()=>{if(!isolated&&section==='restaurants')controller.enter();return()=>controller.leave();},[controller,isolated,section]);
  useEffect(()=>()=>controller.dispose(),[controller]);
  return <AccessGate area="admin" operation="restaurant-access">{isolated?<Workspace/>:<AdminPage controller={controller} owner={adminOwnerKey(identity)} section={section}/>}</AccessGate>;
};
AdminRoute.propTypes={Workspace:()=>null};export default AdminRoute;
