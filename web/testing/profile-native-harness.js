import '../src/style.css';import {ChainWorker,marketSnapshot}from'../src/core/chain.js';import {CONFIG}from'../src/config.js';import contracts from'../src/generated/contracts.json';import {openAppFeatures}from'../src/app-features-ui.js';import {APP_MARKET_WRITES}from'../src/core/app-market-commands.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('LOCAL_ONLY');
const address='0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77',access=new AbortController(),session={identity:{name:'Test13',publicKey:'a'.repeat(64),binding:{address,kind:'existing'}},actionSignal:access.signal,withSecret(){throw Error('TEST_NO_SIGNING');}};
const counts={},unexpected=[];let opened;
document.querySelector('#open').onclick=async()=>{
 if(opened?.open)return;const chain=new ChainWorker(),fixture=await(await fetch('/artifacts/public-market-snapshot.json')).json(),account=fixture.account,snapshot=marketSnapshot(chain,account,access.signal);
 const native=(view,args={})=>chain.call({op:'nativeMarketRead',view,account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now:Math.floor(Date.now()/1000),wallet:address,...args});
 const configs=await Promise.all([15,23,24,25].map(async key=>({key,value:(await snapshot.get('getConfig',{key:String(key)})).value0})));
 const service={eventsView(){},async invoke(command,args={}){
 counts[command]=(counts[command]||0)+1;document.querySelector('#status').dataset.calls=JSON.stringify(counts);
 if(APP_MARKET_WRITES.includes(command))throw Error('TEST_NO_SIGNING');
 if(command==='get_local_wallet_info'||command==='get_wallet_info')return {address,wallet_name:'Test13',name:'Test13'};
 if(command==='get_web_profile'){
  counts[args.view]=(counts[args.view]||0)+1;document.querySelector('#status').dataset.calls=JSON.stringify(counts);
  if(args.view==='history')return {version:1,wallet:CONFIG.dapp+'::'+address.slice(2),records:[],before:null};
  const value=args.view==='summary'?{stats:await snapshot.get('getCreatorStats',{creator:address}),configs,invitationCount:0}:args.view==='personal'?await native('personal',{before:args.beforeId??null,limit:args.limit}):[];
  return {version:1,wallet:address,address,name:'Test13',revision:'a'.repeat(64),value};
 }
 if(command==='get_market_ban_status')return {banned:false,permanent:false,temp_ban_until:0,reason:'',ban_policy_version:1};
 if(command==='get_market_operations'||command==='recheck_market_operations')return [];
 if(command==='start_market_sse'||command==='start_market_subscription')return null;
 if(command==='get_platform')return 'web';
 if(command==='get_app_state')return {biometric_enabled:false,password_biometric_enabled:false,language:'ru'};
 if(['has_stored_wallet_password','is_password_biometric_enabled'].includes(command))return false;
 unexpected.push(command);document.querySelector('#status').dataset.unexpected=JSON.stringify(unexpected);throw Error('UNEXPECTED_PROFILE_READ:'+command);
 },close(){chain.close();}};
 opened=openAppFeatures({session,service,route:'market-main',params:{tab:'my',myBetsSubtab:'menu'},language:'ru',appShell:true,onBack:()=>{},onNavigate:()=>{}});
};
