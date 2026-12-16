import { deliveryCartBinding,deliveryQuoteValid,deliveryQuoteFailure } from './deliveryQuotes.js';
const initial=()=>({binding:'',cart:null,studentId:null,validated:false,destinations:[],destinationId:'',phase:'idle',quote:null,quotePhase:'idle',reviewed:false,error:'',notice:''});
export function createDeliveryQuoteState(client,{onAccessError=()=>{},now=()=>Date.now()}={}){
  let state=initial(),generation=0,request=null;const listeners=new Set();
  const set=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());};
  const resetRequest=()=>{generation++;request?.abort();};
  const busy=()=>state.phase==='loading'||['loading','checking'].includes(state.quotePhase);
  async function run(kind){
    if(!state.binding||busy()||kind==='create'&&(state.phase!=='ready'||!state.validated||!state.destinations.some(row=>row.id===state.destinationId)))return;
    resetRequest();const gen=generation,current=new AbortController();request=current;
    set(kind==='destinations'?{phase:'loading',reviewed:false,error:''}:{quotePhase:kind==='create'?'loading':'checking',reviewed:false,error:'',...(kind==='create'?{quote:null,notice:''}:{})});
    try{
      const result=kind==='destinations'?await client.destinations(state.cart,state.studentId,{signal:current.signal}):kind==='create'?await client.create(state.cart,state.studentId,state.destinationId,{signal:current.signal}):await client.read(state.quote.id,state.cart,state.studentId,state.destinationId,{signal:current.signal});
      if(current.signal.aborted||generation!==gen)return;
      if(kind==='destinations'){
        const same=state.destinations.find(row=>row.id===state.destinationId),next=result.find(row=>row.id===state.destinationId),changed=!next||same?.version!==next.version||same?.configurationVersion!==next.configurationVersion;
        set({destinations:result,phase:'ready',destinationId:next?state.destinationId:'',...(changed?{quote:null,quotePhase:'idle',reviewed:false,notice:state.quote?'Delivery configuration changed. Request and review a new quote.':state.notice}:{})});
      }else set({quote:result,quotePhase:'ready',notice:deliveryQuoteValid(result,now())?'Server quote received. Review the current prices, destination, fee and total.':'This quote is expired or changed. Request and review a new quote.'});
    }catch(error){if(current.signal.aborted||generation!==gen)return;set({error:deliveryQuoteFailure(error),...(kind==='destinations'?{phase:'error'}:{quotePhase:'error'})});if([401,403].includes(error?.status))void onAccessError();}
  }
  const api={subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},getSnapshot:()=>state,
    sync(cart,identity,validated){
      let binding='';try{if(identity?.status==='ready'&&identity.role==='student'&&identity.verification?.status==='verified')binding=deliveryCartBinding(cart,identity.user.id);}catch{/* Invalid/demo data cannot enter this client. */}
      if(binding!==state.binding){resetRequest();const previous=state;state=initial();set({binding,cart:binding?structuredClone(cart):null,studentId:binding?identity.user.id:null,validated:validated===true,notice:previous.quote&&binding?'Cart contents or prices changed. Request and review a new quote.':''});if(binding)void run('destinations');}
      else if(state.validated!==validated)set({validated:validated===true,reviewed:false});
    },
    reloadDestinations:()=>run('destinations'),
    select(id){if(busy()||!state.destinations.some(row=>row.id===id)&&id!=='')return;resetRequest();set({destinationId:id,quote:null,quotePhase:'idle',reviewed:false,error:'',notice:'Destination changed. Request and review a new quote.'});},
    create:()=>run('create'),
    refresh(){if(state.quote&&!busy())return run('read');},
    review(value){if(!busy()&&state.phase==='ready'&&state.quotePhase==='ready'&&state.validated&&deliveryQuoteValid(state.quote,now()))set({reviewed:value===true});},
    expire(){if(state.quote&&!deliveryQuoteValid(state.quote,now()))set({reviewed:false,notice:'This quote is expired or changed. Request and review a new quote.'});},
    dispose(){resetRequest();state=initial();listeners.clear();},
  };return api;
}
