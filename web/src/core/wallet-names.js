import {CONFIG} from '../config.js';
// Имена кошельков #4ALL (13.11.2026): только нужные адреса из снимка сервера (запрос
// «names», до 100 за раз), а не весь контракт маркета в каждом браузере. Если сервер
// недоступен — прежний путь: контракт маркета из сети.
export function walletNamesReader({archive,chain,fetchAccount,marketSnapshot}){
 return async addresses=>{
  const list=[...new Set((addresses||[]).filter(a=>typeof a==='string'&&/^0:[0-9a-f]{64}$/i.test(a)).map(a=>a.toLowerCase()))];
  if(!list.length)return {};
  const keep=map=>Object.fromEntries(list.map(a=>[a,map?.[a]]).filter(([,n])=>typeof n==='string'&&n));
  try{
   if(!archive?.marketRead)throw Error('ARCHIVE_UNAVAILABLE');const out={};
   for(let i=0;i<list.length;i+=100){const page=await archive.marketRead('names',{addresses:list.slice(i,i+100)});Object.assign(out,page?.value||{});}
   return keep(out);
  }catch(error){
   if(!chain||!fetchAccount||!marketSnapshot)throw error;
   const value=await marketSnapshot(chain,await fetchAccount(CONFIG.market)).get('walletNamesByAddress',{});
   return keep(value?.walletNamesByAddress||value||{});
  }
 };
}
