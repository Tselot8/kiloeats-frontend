import { restaurantUuid } from './restaurantProfileClient.js';
import { findCampus } from './studentBrowsing.js';
import { validateAdminReason } from '../../shared/adminAccess.js';
const statuses=['pending','approved','rejected'],actions=['restaurant-approved','restaurant-rejected','staff-assigned','staff-revoked'];
const text=(value,max=1000)=>typeof value==='string'&&[...value].length<=max;
const version=value=>Number.isInteger(value)&&value>0&&value<=2147483647;
const date=value=>typeof value==='string'&&Number.isFinite(Date.parse(value));
export class AdminRestaurantError extends Error {
  constructor(code,{status=0,uncertain=false}={}){super('The admin request could not be confirmed.');this.code=code;this.status=status;this.uncertain=uncertain;}
}
const malformed=()=>new AdminRestaurantError('MALFORMED_RESPONSE');
export function parseAdminRestaurant(row) {
  if(!row||!restaurantUuid(row.id)||!text(row.name,500)||!row.name.trim()||!text(row.location,300)||!text(row.openingHours,200)||!text(row.cuisineType,120)
    ||!version(row.version)||!statuses.includes(row.status)||typeof row.selfReviewBlocked!=='boolean'||!date(row.createdAt)||!Array.isArray(row.campusIds)
    ||row.campusIds.some(id=>!findCampus(id))||new Set(row.campusIds).size!==row.campusIds.length)throw malformed();
  return Object.fromEntries(['id','name','location','openingHours','cuisineType','campusIds','status','version','createdAt','selfReviewBlocked'].map(key=>[key,row[key]]));
}
export function parseAdminDetail(data,id) {
  const restaurant=parseAdminRestaurant(data?.restaurant);
  if(restaurant.id!==id||!Array.isArray(data.memberships)||!Array.isArray(data.audit))throw malformed();
  const memberships=data.memberships.map(row=>{
    if(!row||!restaurantUuid(row.userId)||!text(row.name,500)||!row.name.trim()||!['active','disabled'].includes(row.accountStatus)||!statuses.includes(row.status)
      ||typeof row.revoked!=='boolean'||(row.revoked&&row.status!=='rejected')||!version(row.version))throw malformed();
    return Object.fromEntries(['userId','name','accountStatus','status','revoked','version'].map(key=>[key,row[key]]));
  });
  const audit=data.audit.map(row=>{
    if(!row||!restaurantUuid(row.id)||!actions.includes(row.action)||!text(row.reason)||!version(row.version)||!date(row.at)||!['approved','rejected'].includes(row.status)
      ||!(row.previousStatus===null||statuses.includes(row.previousStatus))||!['admin','local-provisioning'].includes(row.actorKind)
      ||(row.actorKind==='admin'?!restaurantUuid(row.actorId):row.actorId!==null)
      ||(row.action.startsWith('staff-')?!restaurantUuid(row.targetUserId):row.targetUserId!==null))throw malformed();
    return Object.fromEntries(['id','actorId','actorKind','targetUserId','action','reason','previousStatus','status','version','at'].map(key=>[key,row[key]]));
  });
  if(new Set(memberships.map(row=>row.userId)).size!==memberships.length||new Set(audit.map(row=>row.id)).size!==audit.length)throw malformed();
  return {restaurant,memberships,audit};
}
const parseAccounts=data=>{
  if(!Array.isArray(data?.accounts)||data.accounts.some(row=>!row||!restaurantUuid(row.id)||!text(row.name,500)||!row.name.trim())||new Set(data.accounts.map(row=>row.id)).size!==data.accounts.length)throw malformed();
  return data.accounts.map(({id,name})=>({id,name}));
};
export function validateAccessDraft(draft) {
  const errors={};
  if(!['review','assign','revoke'].includes(draft?.kind))errors.decision='Choose a supported action.';
  if(draft?.kind==='review'&&!['approved','rejected'].includes(draft.decision))errors.decision='Choose Approve or Reject.';
  if(['assign','revoke'].includes(draft?.kind)&&!restaurantUuid(draft.userId))errors.userId='Explicitly choose an existing staff account.';
  const reason=validateAdminReason(draft?.reason??'',draft?.kind==='revoke'||(draft?.kind==='review'&&draft.decision==='rejected'));if(reason)errors.reason=reason;
  return errors;
}
export function createAdminRestaurantClient({fetcher=(...args)=>fetch(...args),timeoutMs=10000}={}) {
  let writing=false;
  async function request(path,{body,signal}={}) {
    const mutation=body!==undefined,controller=new AbortController(),abort=()=>controller.abort();signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();const timer=setTimeout(abort,timeoutMs);
    try {
      const response=await fetcher(path,{method:mutation?'POST':'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:controller.signal,
        headers:{Accept:'application/json',...(mutation?{'Content-Type':'application/json','X-CSRF-Token':body.csrf}:{})},...(mutation?{body:JSON.stringify(body.payload)}:{})});
      if(!response.ok){let code='HTTP_ERROR';try{const data=await response.json();if(/^[A-Z_]{1,60}$/.test(data?.error?.code))code=data.error.code;}catch{/* Never display arbitrary service text. */}throw new AdminRestaurantError(code,{status:response.status,uncertain:mutation&&response.status>=500});}
      if(response.status!==200||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')||''))throw new AdminRestaurantError('MALFORMED_RESPONSE',{uncertain:mutation});
      try{return await response.json();}catch(error){throw new AdminRestaurantError(error instanceof SyntaxError?'MALFORMED_RESPONSE':controller.signal.aborted?'ABORTED':'NETWORK_ERROR',{uncertain:mutation});}
    }catch(error){if(error instanceof AdminRestaurantError)throw error;throw new AdminRestaurantError(controller.signal.aborted?'ABORTED':'NETWORK_ERROR',{uncertain:mutation});}
    finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
  }
  const path=id=>{if(!restaurantUuid(id))throw new AdminRestaurantError('INVALID_RESTAURANT');return `/api/admin/restaurants/${id}`;};
  return Object.freeze({
    async list({signal}={}){
      const data=await request('/api/admin/restaurants',{signal});if(!Array.isArray(data?.restaurants))throw malformed();
      const restaurants=data.restaurants.map(parseAdminRestaurant);if(new Set(restaurants.map(row=>row.id)).size!==restaurants.length)throw malformed();return restaurants;
    },
    async read(id,{signal}={}){
      const [data,accounts]=await Promise.all([request(path(id),{signal}),request('/api/admin/staff-accounts',{signal})]);return {...parseAdminDetail(data,id),accounts:parseAccounts(accounts)};
    },
    async save(original,draft,actorId,{signal}={}){
      if(writing)throw new AdminRestaurantError('BUSY');
      if(Object.keys(validateAccessDraft(draft)).length||!restaurantUuid(actorId))throw new AdminRestaurantError('INVALID_ACCESS_COMMAND');
      const root=path(original?.restaurant?.id),member=original.memberships.find(row=>row.userId===draft.userId);
      const expected=draft.kind==='review'?original.restaurant.version:member?.version??0;
      if((draft.kind==='review'&&(original.restaurant.status!=='pending'||original.restaurant.selfReviewBlocked))
        ||(draft.kind==='assign'&&(original.restaurant.status!=='approved'||member?.status==='approved'))
        ||(draft.kind==='revoke'&&member?.status!=='approved'))throw new AdminRestaurantError('ACCESS_CONFLICT',{status:409});
      const url=draft.kind==='review'?`${root}/review`:draft.kind==='assign'?`${root}/memberships`:`${root}/memberships/${draft.userId}/revoke`;
      const payload={version:expected,reason:draft.reason.trim(),...(draft.kind==='review'?{decision:draft.decision}:draft.kind==='assign'?{userId:draft.userId}:{})};
      writing=true;
      try{
        const proof=await request('/auth/csrf',{signal});if(typeof proof?.csrfToken!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(proof.csrfToken))throw malformed();
        const data=await request(url,{body:{payload,csrf:proof.csrfToken},signal});
        try{
          const saved=parseAdminDetail(data,original.restaurant.id),status=draft.kind==='review'?draft.decision:draft.kind==='assign'?'approved':'rejected';
          const target=draft.kind==='review'?saved.restaurant:saved.memberships.find(row=>row.userId===draft.userId);
          const action=draft.kind==='review'?`restaurant-${status}`:draft.kind==='assign'?'staff-assigned':'staff-revoked';
          if(target?.status!==status||target.version!==expected+1||!saved.audit.some(row=>row.actorId===actorId&&row.action===action&&row.version===expected+1&&row.targetUserId===(draft.kind==='review'?null:draft.userId)))throw malformed();
          return {...saved,accounts:original.accounts};
        }catch{throw new AdminRestaurantError('MALFORMED_RESPONSE',{uncertain:true});}
      }finally{writing=false;}
    },
  });
}
export const ADMIN_RESTAURANT_CLIENT=createAdminRestaurantClient();
