import { validateVerificationReview } from './verificationClient.js';
export const verificationOwner=(identity,admin=false)=>identity?.status==='ready'&&identity.role===(admin?'admin':'student')?identity.user?.id??null:null;
export const verificationFailure=error=>error?.uncertain?'The outcome is uncertain. No request was repeated. Read the current state and history before another action.'
  :error?.status===409?'The verification state changed or this action was already decided. Your input is kept. Read the current state before continuing.'
    :error?.code==='MANUAL_REVIEW_DISABLED'?'Approval is disabled by server policy. A request is not proof of enrollment.'
      :[401,403].includes(error?.status)?'Access was denied. Check the current account or review policy. No write was repeated.'
        :error?.status===400?'The request or review note was rejected. Your input is kept; check the fields.'
          :'The verification service is unavailable or returned malformed data. Previously loaded information and input are kept.';
const initial=()=>({owner:null,data:null,detail:null,selected:'',phase:'idle',detailPhase:'idle',draft:null,base:null,saving:false,blocked:false,uncertain:false,suspended:false,review:null,reviewing:false,error:'',success:''});
export function createVerificationState(client,{admin=false,onAccessError=()=>{},onStudentUpdate=()=>{}}={}){
  let state=initial(),generation=0,paused=true,entered=false,request=null;const listeners=new Set();
  const set=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());};
  const reset=()=>{generation++;request?.abort();state=initial();};
  const active=owner=>!paused&&owner&&owner===state.owner;
  const notify=error=>{if([401,403].includes(error?.status)&&error.code!=='MANUAL_REVIEW_DISABLED')void onAccessError();};
  async function read(kind='main'){
    if(paused||state.saving||state.draft&&kind!=='review'||kind!=='main'&&admin&&!state.selected)return;
    request?.abort();const current=new AbortController();request=current;const gen=generation;
    set(kind==='review'?{reviewing:true,error:''}:kind==='detail'?{detailPhase:'loading',error:''}:{phase:'loading',error:'',success:''});
    try{
      const result=await client.read(admin?(kind==='main'?'list':'detail'):'student',state.selected,{signal:current.signal});if(current.signal.aborted||gen!==generation)return;
      set(kind==='review'?{review:result,reviewing:false}:kind==='detail'?{detail:result,detailPhase:'ready'}:{data:result,phase:'ready',...(admin&&state.detail?{detailPhase:'stale'}:{})});
      if(!admin&&kind!=='detail')void onStudentUpdate();
    }catch(error){if(current.signal.aborted||gen!==generation)return;set({error:verificationFailure(error),...(kind==='review'?{reviewing:false}:kind==='detail'?{detailPhase:'error'}:{phase:'error'})});notify(error);}
  }
  const close=()=>set({draft:null,base:null,blocked:false,uncertain:false,suspended:false,review:null,reviewing:false,error:''});
  const adopt=result=>admin?{detail:result,detailPhase:'ready',data:state.data?{...state.data,requests:state.data.requests.map(row=>row.id===result.request.id?result.request:row),policy:result.policy}:state.data}:{data:result,phase:'ready'};
  const api={subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
    identify(identity){if(identity?.status!=='ready'){paused=true;return;}const owner=verificationOwner(identity,admin);paused=!owner;if(owner!==state.owner){reset();set({owner});if(entered&&owner)void read();}},
    enter(){entered=true;if(state.phase==='idle')void read();},leave(){entered=false;},reload:()=>read(),
    select(id,owner){if(!active(owner)||state.draft||state.saving||!state.data?.requests.some(row=>row.id===id))return;generation++;request?.abort();set({selected:id,detail:null,detailPhase:'idle',error:'',success:''});void read('detail');},reloadDetail:()=>read('detail'),
    open(owner){const base=admin?state.detail:state.data;if(!active(owner)||state.draft||state.saving||state.phase!=='ready'||!base||(admin?(state.detailPhase!=='ready'||base.request.status!=='pending'||base.request.studentId===owner||base.request.accountStatus!=='active'):!['not-submitted','rejected'].includes(base.verification.status)))return;set({base,draft:{decision:'',reason:'',enrollmentAttested:false},error:'',success:'',blocked:false});},
    edit(patch,owner){if(active(owner)&&state.draft&&!state.saving&&!state.reviewing)set({draft:{...state.draft,...patch}});},
    cancel(owner){if(active(owner)&&!state.saving){request?.abort();if(state.uncertain)set({suspended:true,reviewing:false});else close();}},
    resume(owner){if(active(owner)&&state.suspended)set({suspended:false});},
    async save(owner){
      if(!active(owner)||!state.draft||state.saving||state.blocked||state.reviewing||admin&&Object.keys(validateVerificationReview(state.draft,state.base.policy.approvalEnabled)).length)return;
      request?.abort();const current=new AbortController();request=current;const gen=generation;set({saving:true,error:'',success:''});
      try{const result=await client.save(state.base,state.draft,owner,{signal:current.signal});if(current.signal.aborted||gen!==generation)return;set({...adopt(result),saving:false});close();set({success:admin?'Review confirmed and recorded in durable history.':'Review request confirmed. A request alone does not prove enrollment.'});if(!admin)void onStudentUpdate();}
      catch(error){if(current.signal.aborted||gen!==generation)return;set({saving:false,error:verificationFailure(error),blocked:error?.uncertain===true||error?.status===409,uncertain:error?.uncertain===true});notify(error);}
    },review:()=>read('review'),
    useCurrent(owner){if(active(owner)&&state.review&&!state.saving&&!state.reviewing){set(adopt(state.review));close();set({success:'Showing the latest read-only state and history. No earlier write was repeated or assumed successful.'});}},
    dispose(){reset();listeners.clear();},
  };return api;
}
