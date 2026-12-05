import {recipientList} from './transfer-model.js';
// Latest input owns the result. A network failure is never "name not found".
export function createRecipientValidation({resolve,onState,signal}){
 let revision=0;
 return async(value,batch=false)=>{
  const version=++revision,current=()=>version===revision&&!signal?.aborted;
  if(!value.trim()){if(current())onState({status:'empty'});return false;}
  try{
   const refs=recipientList(value,batch);if(current())onState({status:'checking'});
   const names=refs.filter(r=>r.name).map(r=>r.name);
   const resolved=names.length?await resolve(names,signal):new Map();
   if(!current())return false;
   const missing=refs.some(r=>r.name&&!resolved.get(r.name));
   onState({status:missing?'notFound':names.length?'found':'addressReady'});return !missing;
  }catch(error){if(current())onState({status:'error',error});return false;}
 };
}
