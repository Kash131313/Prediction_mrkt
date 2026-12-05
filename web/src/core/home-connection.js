import {deadline} from './read-network.js';

// The network stream is served by our API: a valid message also proves API reachability.
export function connectHomeStatus({api,accept,signal,fetchImpl=fetch,source=url=>new EventSource(url),now=Date.now,setTimer=setInterval,clearTimer=clearInterval}){
 const requestFetch=fetchImpl.bind(globalThis);let disposed=false,stream,pending,lastProof=null;
 const valid=()=>!disposed&&!signal?.aborted;
 const fresh=()=>lastProof!==null&&now()-lastProof>=0&&now()-lastProof<=45000;
 const prove=()=>{if(valid()){lastProof=now();accept.server(true);}};
 const unknown=()=>{if(valid()&&!fresh())accept.server(null);};
 function openStream(){
  if(!valid()||stream)return;
  stream=source(api+'/api/network/events');
  stream.onmessage=event=>{
   if(!valid())return;
   try{const value=JSON.parse(event.data);
    if(Number.isSafeInteger(value?.seq_no)&&value.seq_no>0&&Number.isFinite(value.block_age_sec)&&value.block_age_sec>=0)prove();
    accept.network(value);
   }catch{accept.network({error:true});}
  };
  stream.onerror=()=>{if(valid()){accept.network({error:true});unknown();void refresh();}};
 }
 async function refresh(){
  if(!valid())return;if(pending)return pending;
  openStream();
  pending=(async()=>{const request=deadline(signal,8000);try{
   const response=await requestFetch(api+'/health',{credentials:'omit',cache:'no-store',redirect:'error',signal:request.signal});
   const value=await response.json();if(!valid())return;
   if(response.ok&&value?.ok===true)prove();else unknown();
  }catch{unknown();}finally{request.close();pending=null;}})();return pending;
 }
 openStream();void refresh();
 // Reuse current stream proof; retry a failed health read without rebuilding the stream.
 const timer=setTimer(()=>{if(!valid())return;unknown();if(lastProof===null||now()-lastProof>=15000)void refresh();},3000);
 function close(){if(disposed)return;disposed=true;clearTimer(timer);stream?.close();stream=null;signal?.removeEventListener('abort',close);}
 signal?.addEventListener('abort',close,{once:true});if(signal?.aborted)close();
 return {refresh,close};
}
