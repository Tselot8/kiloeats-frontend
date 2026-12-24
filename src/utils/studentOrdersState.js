import { studentOrderFailure,StudentOrderError } from './studentOrdersClient.js';
const listInitial=()=>({orders:[],cursor:null,nextCursor:null,previous:[],phase:'idle',error:'',updatedAt:null});
const detailInitial=(reference=null)=>({reference,order:null,phase:'idle',error:'',updatedAt:null,missing:false});
const initial=()=>({owner:null,list:listInitial(),detail:detailInitial(),cancellation:null,notice:''});
export const studentOrdersOwner=identity=>identity?.status==='ready'&&identity.role==='student'?identity.user.id:null;
export function createStudentOrdersState(client,{onAccessError=()=>{},now=()=>new Date().toISOString()}={}){
 let state=initial(),paused=true,entered=false,route=null,epoch=0,readSequence=0,readRequest=null,writeRequest=null;const listeners=new Set();
 const set=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());},active=owner=>!paused&&owner&&state.owner===owner;
 const blocked=()=>state.cancellation&&['confirm','submitting','uncertain','conflict','checking'].includes(state.cancellation.phase);
 const notify=error=>{if([401,403].includes(error?.status))void onAccessError();};
 const newest=order=>[state.detail.order,state.cancellation?.result,...state.list.orders].filter(row=>row?.reference===order.reference&&row.studentId===order.studentId).reduce((latest,row)=>row.version>latest.version?row:latest,order);
 const adopt=order=>({list:{...state.list,orders:state.list.orders.map(row=>row.reference===order.reference?order:row)},...(state.detail.reference===order.reference?{detail:{...state.detail,order,phase:'ready',error:'',missing:false,updatedAt:now()}}:{})});
 async function read(kind,cursor=state.list.cursor,previous=state.list.previous){
  if(!active(state.owner)||!entered)return;readRequest?.abort();const request=new AbortController();readRequest=request;const seq=++readSequence,ownEpoch=epoch,owner=state.owner,reference=state.detail.reference;
  set({[kind]:{...state[kind],phase:'loading',error:''}});
  try{const result=kind==='list'?await client.list(owner,{before:cursor,signal:request.signal}):await client.read(reference,owner,{signal:request.signal});if(request.signal.aborted||ownEpoch!==epoch||seq!==readSequence)return;if(kind==='list'?result.orders.some(row=>row.studentId!==owner):result.studentId!==owner)throw new StudentOrderError('MALFORMED_RESPONSE');
   if(kind==='list')set({list:{...result,orders:result.orders.map(newest),cursor,previous,phase:'ready',error:'',updatedAt:now()}});else set({detail:{reference,order:newest(result),phase:'ready',error:'',missing:false,updatedAt:now()}});
  }catch(error){if(request.signal.aborted||ownEpoch!==epoch||seq!==readSequence)return;set({[kind]:{...state[kind],phase:'error',error:studentOrderFailure(error),...(kind==='detail'?{missing:error.status===404}:{})}});notify(error);}
 }
 const api={subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
  identify(identity){if(identity?.status!=='ready'){paused=true;return;}const owner=studentOrdersOwner(identity),changed=owner!==state.owner;paused=!owner;if(changed){epoch++;readSequence++;readRequest?.abort();writeRequest?.abort();state=initial();set({owner,detail:detailInitial(route)});if(owner&&entered)void read(route===null?'list':'detail');}else if(owner&&entered&&state[route===null?'list':'detail'].phase==='idle')void read(route===null?'list':'detail');},
  enter(reference=null){const changed=route!==reference||!entered;entered=true;route=reference;if(changed){readRequest?.abort();readSequence++;if(reference!==state.detail.reference)set({detail:detailInitial(reference)});if(active(state.owner))void read(reference===null?'list':'detail');}},
  leave(){entered=false;readSequence++;readRequest?.abort();if(['confirm','failed'].includes(state.cancellation?.phase))set({cancellation:null});},
  refresh(){if(route===null)return read('list',null,[]);return read('detail');},retry(){return read(route===null?'list':'detail');},
  next(){if(state.list.phase!=='loading'&&state.list.nextCursor)return read('list',state.list.nextCursor,[...state.list.previous,state.list.cursor]);},
  previous(){if(state.list.phase!=='loading'&&state.list.previous.length)return read('list',state.list.previous.at(-1),state.list.previous.slice(0,-1));},
  open(owner){const order=state.detail.order;if(!active(owner)||blocked()||state.detail.phase!=='ready'||order?.status!=='Pending'||state.detail.missing)return;set({cancellation:{reference:order.reference,base:structuredClone(order),phase:'confirm',dialogOpen:true,error:''},notice:''});},
  dismiss(owner){if(!active(owner)||state.cancellation?.phase==='submitting')return;if(['uncertain','conflict','checking'].includes(state.cancellation?.phase))set({cancellation:{...state.cancellation,dialogOpen:false}});else set({cancellation:null});},
  async cancel(owner){const c=state.cancellation;if(!active(owner)||!c||!['confirm','failed'].includes(c.phase))return;const ownEpoch=epoch,request=new AbortController();writeRequest=request;set({cancellation:{...c,phase:'submitting',error:''}});
   try{const order=await client.cancel(c.base,owner,{signal:request.signal});if(request.signal.aborted||ownEpoch!==epoch)return;if(order.studentId!==owner)throw new StudentOrderError('MALFORMED_RESPONSE',{uncertain:true});set({...adopt(order),cancellation:{...c,result:order,phase:'confirmed',dialogOpen:false,error:''},notice:'Cancellation confirmed. No payment collection or refund is recorded.'});}
   catch(error){if(request.signal.aborted||ownEpoch!==epoch)return;set({cancellation:{...c,phase:error.uncertain?'uncertain':error.status===409?'conflict':'failed',dialogOpen:!error.uncertain&&error.status!==409,error:studentOrderFailure(error)}});notify(error);}
  },
  async reconcile(owner){const c=state.cancellation;if(!active(owner)||!c||!['uncertain','conflict'].includes(c.phase))return;const request=new AbortController();writeRequest=request;const ownEpoch=epoch;set({cancellation:{...c,phase:'checking',error:''}});
   try{const result=await client.read(c.reference,owner,{signal:request.signal});if(request.signal.aborted||ownEpoch!==epoch)return;if(result.studentId!==owner)throw new StudentOrderError('MALFORMED_RESPONSE');const order=newest(result),resolved=order.version>c.base.version;set({...adopt(order),cancellation:{...c,...(resolved?{result:order}:{}),phase:resolved?'resolved':c.phase,dialogOpen:false,error:resolved?'':'No newer version is recorded yet. This does not prove the request failed. Check again; do not repeat the cancellation.'},notice:resolved?`Read-only check: current server status is ${order.status}. No cancellation was repeated.`:''});}
   catch(error){if(request.signal.aborted||ownEpoch!==epoch)return;set({cancellation:{...c,error:studentOrderFailure(error)}});notify(error);}
  },
  dispose(){epoch++;readSequence++;readRequest?.abort();writeRequest?.abort();state=initial();listeners.clear();},
 };return api;
}
