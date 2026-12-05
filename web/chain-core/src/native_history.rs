//! Browser boundaries around unchanged original archive/finalized-history readers.
use super::*;
use serde::{Serialize,Deserialize};
#[cfg(test)]
use tvm_abi::{Token,Uint as AbiUint};
use crate::blockchain::{PM_ADDRESS,DAPP_ID,PM_ABI_JSON};
type Result<T,E=String>=std::result::Result<T,E>;
mod creation_receipt {use super::DAPP_ID;include!("generated/claim-identity.rs");}
#[rustfmt::skip]
#[path="generated/notification-facts.rs"]
mod notification_facts;
mod secondary_history {
 include!("generated/secondary-history.rs");
 include!("generated/secondary-archive.rs");
}
const DOMAIN:&str="#4ALL financial archive access\n";
const ORIGIN:&str="https://4all.website:8443";
include!("generated/archive-proof-helpers.rs");
pub(super) fn archive_proof(v:&Value)->Result<Value>{
 struct Info{public_key:String,wallet_name:String}
 let info=Info{public_key:field(v,"publicKey")?.into(),wallet_name:field(v,"walletName")?.into()};
 if !blockchain::wallet_transfer::hash(&info.public_key)||info.public_key=="0".repeat(64)||info.wallet_name.len()<3||info.wallet_name.len()>20||!info.wallet_name.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'||b==b'-'){return Err("ARCHIVE_PROOF".into());}
 let raw=blockchain::wallet_transfer::wallet_address(field(v,"wallet")?)?;
 let address=format!("{}::{}",DAPP_ID,&raw[2..]);let secret_hash=field(v,"secretHash")?;
 if !blockchain::wallet_transfer::hash(secret_hash)||secret_hash=="0".repeat(64){return Err("ARCHIVE_PROOF".into());}
 let response=&v["response"];let message=response["message"].as_str().filter(|s|s.len()<4096).ok_or("ARCHIVE_PROOF")?;
 let p:Value=serde_json::from_str(message.strip_prefix(DOMAIN).ok_or("ARCHIVE_PROOF")?).map_err(|_|"ARCHIVE_PROOF")?;
 let timestamp=proof_timestamp(response,v["now"].as_u64().ok_or("ARCHIVE_TIME")?)?;
 include!("generated/archive-proof-guard.rs");
 Ok(json!({"message":message,"challengeId":p["challengeId"],"timestamp":timestamp}))
}
pub(super) fn history(v:&Value)->Result<Value>{
 let wallet=blockchain::wallet_transfer::wallet_address(field(v,"wallet")?)?;
 let until=v["until"].as_u64().and_then(|n|u32::try_from(n).ok()).filter(|n|*n>0);
 if !v["until"].is_null()&&until.is_none(){return Err("SECONDARY_HISTORY_READ".into());}
 let before=match v.get("before"){None|Some(Value::Null)=>None,Some(Value::String(s)) if !s.is_empty()&&s.len()<=512&&!s.chars().any(char::is_control)=>Some(s.as_str()),_=>return Err("SECONDARY_HISTORY_READ".into())};
 let page=if v["source"]=="archive"{
  secondary_history::archived(&wallet,v["response"].clone(),until)?
 }else if v["source"]=="network"{
  let until=until.ok_or("SECONDARY_HISTORY_READ")?;
  let (trades,before)=secondary_history::rows(&v["response"],&wallet,before,until)?;
  secondary_history::Page{wallet:wallet.clone(),trades,before,until,history_complete:false,source:"network".into()}
 }else{return Err("SECONDARY_HISTORY_READ".into());};
 // IDs remain under the original app safe-number ceiling; incomplete metadata
 // remains explicit until best-effort enrichment from one frozen PM snapshot.
 for t in &page.trades{if t.event_id==0||t.bet_id==0||t.event_id>9_007_199_254_740_991||t.bet_id>9_007_199_254_740_991||t.created_at>=page.until{return Err("SECONDARY_HISTORY_READ".into());}}
 serde_json::to_value(page).map_err(fail)
}

#[cfg(test)]
mod tests{
 use super::*;
 #[test]
 fn secondary_history_decodes_native_finalized_trade_fixture_and_exports(){
  let node=notification_facts::flow_fixture_browser().remove(0);
  let response=json!({"data":{"blockchain":{"account":{"transactions":{"edges":[{"cursor":"c1","node":node}],"pageInfo":{"hasPreviousPage":false}}}}}});
  let v=json!({"wallet":format!("0:{}","a".repeat(64)),"source":"network","response":response,"before":"d1","until":100});
  let page=history(&v).unwrap();assert_eq!(page["trades"][0]["side"],"sell");assert_eq!(page["trades"][0]["price_nano"],"100");assert_eq!(page["before"],"c1");
  for patch in [json!({"status_name":"Preliminary"}),json!({"id":"0".repeat(64)}),json!({"account_addr":format!("0:{}","b".repeat(64))}),json!({"boc":"bad"})]{let mut bad=v.clone();for(k,x)in patch.as_object().unwrap(){bad["response"]["data"]["blockchain"]["account"]["transactions"]["edges"][0]["node"][k]=x.clone();}assert!(history(&bad).is_err());}
  if let Ok(path)=std::env::var("ASTRA_WEB_HISTORY_FIXTURE"){std::fs::write(path,serde_json::to_vec(&v).unwrap()).unwrap();}
 }
 #[test]
 fn archive_challenge_uses_native_full_scope_guard_and_server_time(){
  let p=json!({"version":1,"origin":ORIGIN,"dapp":DAPP_ID,"walletAddress":format!("{}::{}",DAPP_ID,"a".repeat(64)),"publicKey":"b".repeat(64),"walletName":"Synthetic_1","secretHash":"c".repeat(64),"challengeId":"d".repeat(64),"expiresAt":1120000});
  let mut v=json!({"wallet":format!("0:{}","a".repeat(64)),"publicKey":"b".repeat(64),"walletName":"Synthetic_1","secretHash":"c".repeat(64),"now":1,"response":{"serverTime":1000000,"challengeId":"d".repeat(64),"message":format!("{DOMAIN}{p}")}});assert_eq!(archive_proof(&v).unwrap()["timestamp"],1000000);
  v["response"]["message"]=json!(format!("{DOMAIN}{{}}"));assert!(archive_proof(&v).is_err());
 }
}
