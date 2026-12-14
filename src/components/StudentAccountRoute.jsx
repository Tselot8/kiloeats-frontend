import { useEffect, useMemo } from 'react';
import { useIdentity } from '../context/IdentityContext.js';
import { VERIFICATION_CLIENT } from '../utils/verificationClient.js';
import { createVerificationState, verificationOwner } from '../utils/verificationState.js';
import AccessGate from './AccessGate.jsx';
import StudentAccountPage from './StudentAccountPage.jsx';
import VerificationWorkspace from './VerificationWorkspace.jsx';
const StudentAccountRoute=()=>{
  const {identity,reload,isolated}=useIdentity();
  const controller=useMemo(()=>createVerificationState(VERIFICATION_CLIENT,{onAccessError:reload,onStudentUpdate:reload}),[reload]);
  useEffect(()=>{if(!isolated)controller.identify(identity);},[controller,identity,isolated]);
  useEffect(()=>{if(!isolated)controller.enter();return()=>controller.leave();},[controller,isolated]);
  useEffect(()=>()=>controller.dispose(),[controller]);
  return <AccessGate area="student">{isolated?<StudentAccountPage/>:<VerificationWorkspace controller={controller} owner={verificationOwner(identity)} identity={identity}/>}</AccessGate>;
};
export default StudentAccountRoute;
