import { createContext,useContext } from 'react';
export const StudentOrdersContext=createContext(null);
export const usePersistentStudentOrders=()=>useContext(StudentOrdersContext);
