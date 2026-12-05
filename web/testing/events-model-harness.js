import {EventsClient} from '../src/core/events-client.js';
import '../src/style.css';
import {ChainWorker,fetchAccount,marketSnapshot} from '../src/core/chain.js';
import {CONFIG} from '../src/config.js';
import contracts from '../src/generated/contracts.json';
import {canonicalAddress} from '../src/core/bytes.js';
import {walletReader} from '../src/core/wallet-identity.js';
import {WalletMarketActions} from '../src/core/wallet-market-actions.js';
import {AppMarketService} from '../src/core/app-market-service.js';
import {APP_MARKET_WRITES} from '../src/core/app-market-commands.js';
import {WalletDirectory} from '../src/core/wallet-directory.js';
import {openAppFeatures} from '../src/app-features-ui.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('LOCAL_ONLY');
const status=document.querySelector('#status'),button=document.querySelector('#open');let opened;
button.onclick=async()=>{if(opened?.open)return;button.disabled=true;status.textContent='Читаем публичные данные Test13…';try{
 const chain=new ChainWorker(),signal=new AbortController().signal,pm=await fetchAccount(CONFIG.market,{signal}),snapshot=marketSnapshot(chain,pm,signal);
 const address=canonicalAddress((await snapshot.get('getAddressByWalletName',{walletName:'Test13'})).value0,CONFIG.dapp);
 const account=await fetchAccount(address,{signal}),info=await chain.call({op:'account',account,address,abi:JSON.stringify(contracts.wallet)},{signal});
 const publicKey=BigInt(info.fields._pubkey).toString(16).padStart(64,'0');const session={identity:{name:'Test13',publicKey,binding:{address,codeHash:info.codeHash,kind:'existing'}},actionSignal:signal,withSecret(){throw Error('TEST_NO_SIGNING');}};
 const reader=walletReader({chain,fetchAccount,marketSnapshot,contracts,config:CONFIG});
 const vault={operationState:async()=>({records:[],blocked:false,creationBatches:[]})};
 const actions=new WalletMarketActions({session,vault,reader,chain,abi:contracts.wallet,pmAbi:contracts.pm,snapshot:marketSnapshot});
 const eventsClient=new EventsClient({archive:{marketRead:async(action,args)=>{
  const data=await eventsClient.publicRead(),rows=data.catalog.events;
  if(action==='catalog')return {...data,value:rows.map(e=>({...e.model._raw,_webCounts:data.counts[e.id],_webCreator:e.model.creator}))};
  if(action==='event'||action==='counts'){const e=rows.find(e=>Number(e.id)===args.eventId);if(!e)throw Error('MARKET_PRIVATE');return {...data,value:action==='counts'?data.counts[e.id]:{...e.model._raw,_webCounts:data.counts[e.id],_webCreator:e.model.creator}};}
  if(action==='stake')return {...data,value:'0'};
  if(action==='ban')return {...data,value:{permanent:false,temp_ban_until:0,reason:'',ban_policy_version:1}};
  if(action==='settlement')return {...data,value:await chain.call({op:'nativeMarketRead',view:'settlement',account:pm,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now:Math.floor(Date.now()/1000),wallet:address,eventId:args.eventId})};
  if(action==='claim'){const value=await snapshot.claim(address,String(args.eventId));return {...data,value:{event_id:args.eventId,bet_token:value.tokenId,total_amount:value.totalAmountNano,positions:value.positions.map(p=>({bet_id:Number(p.betId),amount:p.amountNano}))}};}
  if(action==='configs')return {...data,value:await Promise.all(args.keys.map(async key=>({key,value:(await snapshot.get('getConfig',{key:String(key)})).value0})))};
  if(action==='names'){const names=await snapshot.get('walletNamesByAddress');return {...data,value:Object.fromEntries(args.addresses.map(a=>[canonicalAddress(a,CONFIG.dapp),names.walletNamesByAddress?.[canonicalAddress(a,CONFIG.dapp)]||'']))};}
  if(action==='creator')return {...data,value:await snapshot.get('getCreatorStats',{creator:canonicalAddress(args.address,CONFIG.dapp)})};
  throw Error('TEST_READ_ONLY');
 }}});
 const market=new AppMarketService({session,reader,chain,actions,eventsClient}),registry=new WalletDirectory({chain});
 const service={eventsView:(active,legacy)=>market.eventsView(active,legacy),async invoke(command,args,options){if(APP_MARKET_WRITES.includes(command))throw Error('TEST_NO_SIGNING');if(market.handles(command))return market.invoke(command,args,options).catch(error=>{console.warn(command,String(error.message).slice(0,180));throw error;});if(command==='get_wallet_name'&&args._webEvents)return market.eventsName(command,args,options);if(command==='get_wallet_name')return registry.name(args.pnAddress,options);if(command==='resolve_wallet_name')return registry.resolve(args.walletName,options);if(command==='get_platform')return 'web';if(command==='get_app_state')return {biometric_enabled:false,password_biometric_enabled:false,language:'ru'};if(['has_stored_wallet_password','is_password_biometric_enabled'].includes(command))return false;throw Error('TEST_READ_ONLY');},close(){market.close();registry.close();chain.close();}};
 opened=openAppFeatures({session,service,route:'market-main',language:'ru',appShell:true,onBack:()=>{},onNavigate:()=>{}});status.textContent='Проверка общего источника событий. Только публичные данные Test13, без входа и отправки.';
 }catch(e){status.textContent='Не удалось открыть стенд: '+e.message;}finally{button.disabled=false;}};
