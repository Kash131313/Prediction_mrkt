import '../src/style.css';import {ChainWorker,marketSnapshot}from'../src/core/chain.js';import {CONFIG}from'../src/config.js';import contracts from'../src/generated/contracts.json';import {openAppFeatures}from'../src/app-features-ui.js';import {APP_MARKET_WRITES}from'../src/core/app-market-commands.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw Error('LOCAL_ONLY');
const address='0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77',access=new AbortController(),session={identity:{name:'Test13',publicKey:'a'.repeat(64),binding:{address,kind:'existing'}},actionSignal:access.signal,withSecret(){throw Error('TEST_NO_SIGNING');}};
const counts={},unexpected=[];let opened;
document.querySelector('#open').onclick=async()=>{
 if(opened?.open)return;const chain=new ChainWorker(),fixture=await(await fetch('/artifacts/public-market-snapshot.json')).json(),account=fixture.account,snapshot=marketSnapshot(chain,account,access.signal);
 const native=(view,args={})=>chain.call({op:'nativeMarketRead',view,account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now:Math.floor(Date.now()/1000),wallet:address,...args});
 
 const service={eventsView(){},async invoke(command,args={}){
 counts[command]=(counts[command]||0)+1;document.querySelector('#status').dataset.calls=JSON.stringify(counts);
 if(APP_MARKET_WRITES.includes(command))throw Error('TEST_NO_SIGNING');
 if(command==='get_local_wallet_info'||command==='get_wallet_info')return {address,wallet_name:'Test13',name:'Test13'};
 if(command==='get_web_secondary'){
  counts[args.view]=(counts[args.view]||0)+1;document.querySelector('#status').dataset.calls=JSON.stringify(counts);
  if(args.view==='history')return {wallet:address,trades:[],before:null,until:Math.floor(Date.now()/1000),source:'archive'};
  const common={bet_id:999,event_id:13,bet_token:3,event_status_code:1,event_deadline:Math.floor(Date.now()/1000)+86400,event_title:'Тестовый макет — не настоящее предложение',outcome_label:'Да',outcome_index:1,amount_nano:'10000',event_creator:'0:'+'c'.repeat(64),event_opponent:'0:'+'0'.repeat(64),event_is_private:false};
  const page=args.view==='listings'?{listings:[{...common,seller:'0:'+'b'.repeat(64),active:true,price_nano:'10000',listing_fee_nano:'0',sale_percent:2,created_at:Math.floor(Date.now()/1000)}],total:1,index_revision:'a'.repeat(64),next_offset:null}:{wallet:address,sold:false,history_total:1,checked_ids:[999],scanned:1,next_before:null,positions:[{...common,owner:address,pool_kind:2,listed:false,claimed:false,ask_price_nano:'0'}]};
  return {revision:'a'.repeat(64),value:{page,names:{['0:'+'b'.repeat(64)]:'Тестовый продавец'}}};
 }
 if(command==='get_market_ban_status')return {banned:false,permanent:false,temp_ban_until:0,reason:'',ban_policy_version:1};
 if(command==='get_market_operations'||command==='recheck_market_operations')return [];
 if(command==='start_market_sse'||command==='start_market_subscription')return null;
 if(command==='get_platform')return 'web';
 if(command==='get_app_state')return {biometric_enabled:false,password_biometric_enabled:false,language:'ru'};
 if(['has_stored_wallet_password','is_password_biometric_enabled'].includes(command))return false;
 unexpected.push(command);document.querySelector('#status').dataset.unexpected=JSON.stringify(unexpected);throw Error('UNEXPECTED_SECONDARY_READ:'+command);
 },close(){chain.close();}};
 opened=openAppFeatures({session,service,route:'market-main',params:{tab:'secondary'},language:'ru',appShell:true,onBack:()=>{},onNavigate:()=>{}});
};
