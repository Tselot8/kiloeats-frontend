import { validateAccessDraft } from './adminRestaurantClient.js';
export const adminOwnerKey=identity=>identity?.status==='ready'&&identity.role==='admin'&&typeof identity.user?.id==='string'&&identity.user.id?identity.user.id:null;
export const adminAccessFailure=error=>error?.uncertain?'The outcome is uncertain. No write was repeated. Load the current restaurant record and audit for read-only review.'
  :error?.status===409?'The record changed or the action was already decided. Your input is kept. Read the current state before another decision.'
    :error?.code==='SELF_REVIEW'?'Another admin must handle this related restaurant. Self-review or self-granted access is not allowed.'
      :error?.code==='INELIGIBLE_STAFF'?'Assignment requires an existing active restaurant-staff account and an approved restaurant. No role was changed.'
        :error?.status===401?'The session is no longer authenticated. Check your identity before continuing.'
          :error?.status===403?'The request was denied. Your current admin permission or CSRF proof may have changed. No write was repeated.'
            :error?.status===400?'The action or reason was rejected. Your input is kept; check the required fields.'
              :error?.status===404?'This restaurant record is unavailable. Refresh the list to check its current state.'
                :'The restaurant access service is unavailable or returned malformed data. Previously loaded data and input are kept.';
const initial=()=>({owner:null,restaurants:[],phase:'idle',selected:'',detail:null,detailPhase:'idle',draft:null,base:null,saving:false,blocked:false,uncertain:false,suspended:false,review:null,reviewing:false,error:'',success:''});
export function createAdminRestaurantState(client,{onAccessError=()=>{}}={}){
  let state=initial(),generation=0,request=null,paused=true,entered=false;const listeners=new Set();
  const set=changes=>{state={...state,...changes};for(const listener of listeners)listener();};
  const active=owner=>!paused&&owner!==null&&owner===state.owner;
  const reset=()=>{generation++;request?.abort();state=initial();};
  const accessError=error=>{if([401,403].includes(error?.status))void onAccessError();};
  const read=async(kind='list')=>{
    if(paused||state.saving||(state.draft&&kind!=='review')||(kind!=='list'&&!state.selected))return;
    request?.abort();const current=new AbortController();request=current;const ownGeneration=generation;
    set(kind==='list'?{phase:'loading',error:'',success:''}:kind==='review'?{reviewing:true,error:''}:{detailPhase:'loading',error:''});
    try{
      const result=kind==='list'?await client.list({signal:current.signal}):await client.read(state.selected,{signal:current.signal});
      if(current.signal.aborted||ownGeneration!==generation)return;
      if(kind==='list'){
        const current=result.find(row=>row.id===state.selected),stale=state.detail&&(!current||current.version!==state.detail.restaurant.version||current.status!==state.detail.restaurant.status);
        set({restaurants:result,phase:'ready',...(stale?{detailPhase:'stale'}:{})});
      }else set(kind==='review'?{review:result,reviewing:false}:{detail:result,detailPhase:'ready'});
    }catch(error){if(current.signal.aborted||ownGeneration!==generation)return;set({error:adminAccessFailure(error),...(kind==='list'?{phase:'error'}:kind==='review'?{reviewing:false}:{detailPhase:'error'})});accessError(error);}
  };
  const adopt=detail=>({detail,detailPhase:'ready',restaurants:state.restaurants.map(row=>row.id===detail.restaurant.id?detail.restaurant:row)});
  const close=()=>set({draft:null,base:null,error:'',blocked:false,uncertain:false,suspended:false,review:null,reviewing:false});
  const api={subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},getSnapshot:()=>state,
    identify(identity){if(identity?.status!=='ready'){paused=true;return;}const owner=adminOwnerKey(identity);paused=!owner;if(owner!==state.owner){reset();set({owner});if(entered&&owner)void read();}},
    enter(){entered=true;if(state.phase==='idle')void read();},leave(){entered=false;},
    reload:()=>read(),
    select(id,owner){if(!active(owner)||state.draft||state.saving||!state.restaurants.some(row=>row.id===id))return;generation++;request?.abort();set({selected:id,detail:null,detailPhase:'idle',error:'',success:''});void read('detail');},
    reloadDetail:()=>read('detail'),
    open(kind,owner,userId=''){
      if(!['review','assign','revoke'].includes(kind))return;
      if(!active(owner)||state.saving||state.draft||state.detailPhase!=='ready'||!state.detail||state.detail.restaurant.selfReviewBlocked)return;
      if(kind==='review'&&state.detail.restaurant.status!=='pending'||kind==='assign'&&state.detail.restaurant.status!=='approved'||kind==='revoke'&&!state.detail.memberships.some(row=>row.userId===userId&&row.status==='approved'))return;
      set({base:state.detail,draft:{kind,userId,decision:'',reason:''},blocked:false,uncertain:false,suspended:false,review:null,error:'',success:''});
    },
    edit(values,owner){if(active(owner)&&state.draft&&!state.saving)set({draft:{...state.draft,...values,kind:state.draft.kind}});},
    cancel(owner){if(active(owner)&&!state.saving){request?.abort();if(state.uncertain)set({suspended:true,reviewing:false});else close();}},
    resume(owner){if(active(owner)&&state.draft&&state.suspended)set({suspended:false});},
    async save(owner){
      if(!active(owner)||!state.draft||state.saving||state.blocked||state.reviewing||Object.keys(validateAccessDraft(state.draft)).length)return;
      request?.abort();const current=new AbortController();request=current;const ownGeneration=generation;set({saving:true,error:'',success:''});
      try{const saved=await client.save(state.base,state.draft,owner,{signal:current.signal});if(current.signal.aborted||ownGeneration!==generation)return;set({...adopt(saved),saving:false});close();set({success:'Access change confirmed and recorded in the durable audit.'});}
      catch(error){if(current.signal.aborted||ownGeneration!==generation)return;set({saving:false,error:adminAccessFailure(error),uncertain:error?.uncertain===true,blocked:error?.uncertain===true||error?.status===409});accessError(error);}
    },
    review:()=>read('review'),
    canRebase(){
      const detail=state.review,draft=state.draft;if(!detail||!draft||detail.restaurant.selfReviewBlocked)return false;
      const membership=detail.memberships.find(row=>row.userId===draft.userId);
      return draft.kind==='review'?detail.restaurant.status==='pending':draft.kind==='assign'?detail.restaurant.status==='approved'&&membership?.status!=='approved'&&detail.accounts.some(row=>row.id===draft.userId):membership?.status==='approved';
    },
    rebase(owner){if(active(owner)&&!state.saving&&!state.reviewing&&api.canRebase())set({...adopt(state.review),base:state.review,blocked:false,uncertain:false,review:null,error:'',success:'Input kept with the deliberately reviewed version. Confirm again to send a new write.'});},
    useCurrent(owner){if(active(owner)&&state.review&&!state.saving&&!state.reviewing){set(adopt(state.review));close();set({success:'Showing the state confirmed by the latest read. This check did not repeat or claim success for the earlier write.'});}},
    dispose(){reset();listeners.clear();},
  };return api;
}
