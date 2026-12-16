import { createContext,useContext } from 'react';
export const BackendOrderContext=createContext(null);
export const useBackendOrder=()=>useContext(BackendOrderContext);
