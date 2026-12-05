import {deadline} from './read-network.js';
const transient=error=>['EVENTS_UNAVAILABLE','ARCHIVE_NETWORK','EVENTS_NETWORK','ARCHIVE_BUSY','ARCHIVE_RATE_LIMIT','ARCHIVE_UNAVAILABLE'].includes(error?.message)||['TypeError','TimeoutError'].includes(error?.name);
const wait=(ms,signal)=>new Promise((resolve,reject)=>{signal.throwIfAborted();const abort=()=>{clearTimeout(timer);reject(signal.reason);},timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);signal.addEventListener('abort',abort,{once:true});});
// Profile, secondary and creation preview reads only. This helper never wraps signing or sending.
export async function readProfile(task,{signal,pause=wait}={}){
 const overall=deadline(signal,35000);try{for(let attempt=0;attempt<8;attempt++){
  overall.signal.throwIfAborted();if(attempt)await pause(500,overall.signal);overall.signal.throwIfAborted();
  const request=deadline(overall.signal,9000);try{return await task(request.signal);}catch(error){overall.signal.throwIfAborted();if(attempt===7||!transient(error)&&!request.signal.aborted)throw error;}finally{request.close();}
 }}finally{overall.close();}
}
