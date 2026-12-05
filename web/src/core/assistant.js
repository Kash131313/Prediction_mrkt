import {wordlist} from '@scure/bip39/wordlists/english.js';
import {CONFIG} from '../config.js';
import {deadline} from './read-network.js';
const words=new Set(wordlist);
// Browser adaptation of app ai_request.rs. The view and bounded history are
// reused unchanged; this preserves the original validation before transport.
export function assistantSensitive(text){
 const lower=text.toLowerCase();if(['private key-----','private key:','приватный ключ:'].some(s=>lower.includes(s))||lower.split(/[^0-9a-f]/).some(s=>s.length>=64))return true;
 let run=0;for(const word of lower.split(/[^\p{L}\p{N}]/u).filter(Boolean)){run=words.has(word)?run+1:0;if(run>=12)return true;}
 for(const label of ['pin','пин','password','пароль','seed','seed phrase','сид','резервная фраза']){let start=0,pos;while((pos=lower.indexOf(label,start))>=0){start=pos+label.length;if(/[\p{L}\p{N}]/u.test(lower[pos-1]||'')||/[\p{L}\p{N}]/u.test(lower[start]||''))continue;const rest=lower.slice(start).trimStart();if(/^[:=]\s*\S/.test(rest)||['pin','пин','password','пароль'].includes(label)&&/^-*\s*\d{4}/.test(rest))return true;}}
 return false;
}
export function validateAssistant(question,history=[]){
 if(typeof question!=='string'||!question.trim())throw Error('EMPTY_QUESTION');if(question.trim().length>1200)throw Error('QUESTION_TOO_LONG');if(assistantSensitive(question))throw Error('SENSITIVE_DATA_BLOCKED');
 if(!Array.isArray(history)||history.length>12||history.length%2||new TextEncoder().encode(JSON.stringify(history)).length>10000)throw Error('AI_HISTORY_INVALID');
 for(const [i,turn]of history.entries()){if(!turn||turn.role!==(i%2?'assistant':'user')||typeof turn.content!=='string'||turn.content.length>4000)throw Error('AI_HISTORY_INVALID');if(assistantSensitive(turn.content))throw Error('SENSITIVE_DATA_BLOCKED');}
 return {question:question.trim(),history:history.map(({role,content})=>({role,content}))};
}
export async function askAssistant(input,{signal,fetcher=fetch}={}){
 const body={...validateAssistant(input.question,input.history),style:input.style==='short'?'short':'detailed'},d=deadline(signal,25000);
 try{d.signal.throwIfAborted();const response=await fetcher(CONFIG.api+'/api/ai-assistant/ask',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',referrerPolicy:'no-referrer',body:JSON.stringify(body),signal:d.signal});const text=await response.text();if(text.length>32768)throw Error('AI_REQUEST_FAILED');let value;try{value=JSON.parse(text);}catch{throw Error('AI_REQUEST_FAILED');}
  d.signal.throwIfAborted();if(!response.ok){const allowed=['SENSITIVE_DATA_BLOCKED','QUESTION_TOO_LONG','AI_HISTORY_INVALID','KNOWLEDGE_BASE_UNAVAILABLE','AI_PROVIDER_RATE_LIMITED','AI_RATE_LIMITED','AI_PROVIDER_AUTH','AI_NOT_CONFIGURED'];throw Error(allowed.includes(value?.error)?value.error:'AI_REQUEST_FAILED');}
  if(typeof value?.answer!=='string'||!value.answer.trim()||value.answer.length>4000)throw Error('AI_REQUEST_FAILED');return {answer:value.answer.trim()};
 }finally{d.close();}
}
