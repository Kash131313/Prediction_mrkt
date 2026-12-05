import {openAppFeatures} from '../src/app-features-ui.js';
import {AppFeatureService} from '../src/core/app-feature-service.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw Error('LOCAL_ONLY');
let access,count=0;document.querySelector('#demo-open').onclick=()=>{
 access=new AbortController();let language=document.querySelector('#demo-language').value;const session={identity:{name:'Synthetic_1',publicKey:'c'.repeat(64),binding:{address:'0:'+'a'.repeat(64)}},actionSignal:access.signal};
 const service=new AppFeatureService({session,language:()=>language,setLanguage:v=>language=v,fetcher:async(_url,options)=>{count++;document.querySelector('#demo-count').textContent=`Запросов помощника: ${count}; отправок операций: 0`;const value=JSON.parse(options.body);return {ok:true,text:async()=>JSON.stringify({answer:`Искусственный ответ (${value.style}). История: ${value.history.length}.`})};}});
 openAppFeatures({session,service,language,route:document.querySelector('#demo-route').value});
};
document.querySelector('#demo-lock').onclick=()=>access?.abort();
