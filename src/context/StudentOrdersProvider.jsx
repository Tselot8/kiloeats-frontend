import { useEffect,useMemo,useSyncExternalStore } from 'react';
import { useIdentity } from './IdentityContext.js';
import { StudentOrdersContext } from './StudentOrdersContext.js';
import { createStudentOrdersState } from '../utils/studentOrdersState.js';
import { STUDENT_ORDERS_CLIENT } from '../utils/studentOrdersClient.js';
const StudentOrdersProvider=({children})=>{
 const {identity,isolated,reload}=useIdentity(),controller=useMemo(()=>createStudentOrdersState(STUDENT_ORDERS_CLIENT,{onAccessError:reload}),[reload]),state=useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 useEffect(()=>{if(!isolated)controller.identify(identity);},[controller,identity,isolated]);useEffect(()=>()=>controller.dispose(),[controller]);
 return <StudentOrdersContext.Provider value={{controller,state}}>{children}</StudentOrdersContext.Provider>;
};
StudentOrdersProvider.propTypes={children:()=>null};export default StudentOrdersProvider;
