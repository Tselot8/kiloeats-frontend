import { approvedRestaurants,profileOwnerKey } from './restaurantProfileState.js';
import { restaurantOrderFailure } from './restaurantOrdersClient.js';
import { ORDER_ACTIONS,validDeclineReason } from '../../shared/orderLifecycle.js';
const initial=()=>({owner:null,restaurants:[],selected:'',orders:[],nextCursor:null,cursor:null,previous:[],phase:'idle',error:'',success:'',lastUpdated:null,detail:null,detailPhase:'idle',detailUpdated:null,reference:'',draft:null,base:null,dialogOpen:false,saving:false,blocked:false,uncertain:false,review:null,reviewing:false});
export function createRestaurantOrdersState(client,{onAccessError=()=>{},now=()=>new Date().toISOString()}={}){
 let state=initial(),paused=true,generation=0,request=null;const listeners=new Set();
 const set=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());},active=owner=>!paused&&owner!==null&&owner===state.owner;
 const reset=()=>{generation++;request?.abort();state=initial();};
 const notify=error=>{if([401,403].includes(error?.status))void onAccessError();};
 async function read(kind='list',cursor=state.cursor,previous=state.previous){
  if(paused||!state.selected||state.saving||state.reviewing||state.phase==='loading'||state.detailPhase==='loading'||state.draft&&kind!=='review'||kind!=='list'&&!state.reference)return;
  request?.abort();const current=new AbortController();request=current;const gen=generation,selected=state.selected;
  set(kind==='review'?{reviewing:true,error:''}:kind==='list'?{phase:'loading',error:'',success:''}:{detailPhase:'loading',error:'',success:''});
  try{const result=kind==='list'?await client.list(selected,{before:cursor,signal:current.signal}):await client.read(selected,state.reference,{signal:current.signal});if(current.signal.aborted||gen!==generation)return;
   if(kind==='list')set({...result,cursor,previous,phase:'ready',lastUpdated:now()});else if(kind==='review')set({review:result,reviewing:false});else set({detail:result,detailPhase:'ready',detailUpdated:now(),orders:state.orders.map(row=>row.id===result.id?result:row)});
  }catch(error){if(current.signal.aborted||gen!==generation)return;set({error:restaurantOrderFailure(error),...(kind==='review'?{reviewing:false}:kind==='list'?{phase:'error'}:{detailPhase:'error'})});notify(error);}
 }
 const api={subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
  identify(identity){if(identity?.status!=='ready'){paused=true;return;}const owner=profileOwnerKey(identity);paused=!owner;if(owner!==state.owner){reset();const restaurants=approvedRestaurants(identity);set({owner,restaurants,selected:restaurants.length===1?restaurants[0].restaurantId:''});if(owner&&state.selected)void read();}else if(owner)set({restaurants:approvedRestaurants(identity)});},
  select(id,owner){if(!active(owner)||state.saving||state.draft||!state.restaurants.some(r=>r.restaurantId===id))return;generation++;request?.abort();const {restaurants}=state;state=initial();set({owner,restaurants,selected:id});void read();},
  reload:()=>read('list',null,[]),retry:()=>read(),
  next(){if(state.nextCursor&&!state.draft)void read('list',state.nextCursor,[...state.previous,state.cursor]);},
  previous(){if(state.previous.length&&!state.draft)void read('list',state.previous.at(-1),state.previous.slice(0,-1));},
  selectOrder(reference,owner){if(!active(owner)||state.saving||state.draft||state.phase==='loading')return;generation++;request?.abort();set({reference,detail:null,detailPhase:'idle',error:'',success:''});void read('detail');},
  reloadDetail:()=>read('detail'),
  open(action,owner){if(!active(owner)||state.draft||state.saving||state.detailPhase!=='ready'||state.phase==='loading'||ORDER_ACTIONS[action]?.from!==state.detail?.status)return;set({base:structuredClone(state.detail),draft:{action,reason:'',handoffConfirmed:false},dialogOpen:true,blocked:false,uncertain:false,review:null,error:'',success:''});},
  edit(patch,owner){if(active(owner)&&state.draft&&!state.saving&&!state.blocked)set({draft:{...state.draft,...patch},error:''});},
  cancel(owner){if(!active(owner)||state.saving)return;if(state.blocked)set({dialogOpen:false});else set({draft:null,base:null,dialogOpen:false,error:'',review:null});},
  resume(owner){if(active(owner)&&state.draft)set({dialogOpen:true});},
  async save(owner){if(!active(owner)||!state.draft||state.saving||state.blocked||state.reviewing||state.draft.action==='decline'&&!validDeclineReason(state.draft.reason)||state.draft.action==='deliver'&&state.draft.handoffConfirmed!==true)return;
   request?.abort();const current=new AbortController();request=current;const gen=generation;set({saving:true,error:''});
   try{const order=await client.transition(state.base,state.draft.action,state.draft,{signal:current.signal});if(current.signal.aborted||gen!==generation)return;set({detail:order,detailUpdated:now(),orders:state.orders.map(row=>row.id===order.id?order:row),draft:null,base:null,dialogOpen:false,saving:false,success:`Order status confirmed: ${order.status}. Cash collection was not recorded.`});}
   catch(error){if(current.signal.aborted||gen!==generation)return;set({saving:false,error:restaurantOrderFailure(error),blocked:error?.uncertain===true||error?.status===409,uncertain:error?.uncertain===true});notify(error);}
  },
  reconcile:()=>read('review'),
  useReviewed(owner){if(!active(owner)||!state.review||state.reviewing||state.saving||state.uncertain&&state.review.version<=state.base.version)return;const order=state.review;set({detail:order,detailPhase:'ready',detailUpdated:now(),orders:state.orders.map(row=>row.id===order.id?order:row),draft:null,base:null,dialogOpen:false,blocked:false,uncertain:false,review:null,error:'',success:`Read-only check: current order status is ${order.status}. No action was repeated.`});},
  dispose(){reset();listeners.clear();},
 };return api;
}
