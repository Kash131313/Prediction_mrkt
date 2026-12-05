//! Browser read/review adapter around the original administrative code.
//! Private administrator keys never enter WASM; no network or submission.
#[path="admin_actions.rs"]
pub(crate) mod actions;
use serde::{Serialize,Deserialize};
use serde_json::{json,Value};
use tvm_abi::{Token,TokenValue,Uint as AbiUint,token::Detokenizer};
use num_traits::ToPrimitive;
use crate::blockchain::{PM_ADDRESS,PM_ABI_JSON};
type Result<T,E=String>=std::result::Result<T,E>;
include!("generated/admin-owner.rs");
include!("generated/admin-stats-type.rs");
include!("generated/admin-notification-read.rs");
include!("generated/admin-wallet-names.rs");
mod config{use super::*;use num_bigint::BigUint;include!("generated/admin-config.rs");}
#[path="generated/admin-stats.rs"]
mod stats;
fn tok_u64(t:&[Token],name:&str)->Result<u64>{t.iter().find_map(|t|match &t.value{TokenValue::Uint(v) if t.name==name=>v.number.to_u64(),_=>None}).ok_or("ADMIN_READ".into())}
fn tok_u8(t:&[Token],name:&str)->Result<u8>{u8::try_from(tok_u64(t,name)?).map_err(|_|"ADMIN_READ".into())}
fn get(v:&Value,name:&str,input:&[Token])->Result<Vec<Token>>{
 let input=Detokenizer::detokenize_to_json_value(input).map_err(super::fail)?;
 #[cfg(test)] if let Some(rows)=v.get("getters").and_then(Value::as_array){
  let row=rows.iter().find(|g|g["name"]==name&&g["input"]==input).ok_or("ADMIN_READ")?;
   return tvm_abi::token::Tokenizer::tokenize_all_params(&tvm_abi::Contract::load(PM_ABI_JSON.as_bytes()).map_err(super::fail)?.function(name).map_err(super::fail)?.outputs,&row["output"]).map_err(super::fail);
 }
 let now=v["now"].as_u64().filter(|n|*n>0&&*n<=u32::MAX as u64).ok_or("ADMIN_TIME")?;
 super::getter_tokens(&json!({"account":super::field(v,"account")?,"address":PM_ADDRESS,"abi":PM_ABI_JSON,"decodeAbi":include_str!("generated/admin-decode-abi.json"),"name":name,"input":input,"now":now}))
}
fn read_config(v:&Value,key:u32)->Result<String>{
 let tokens=get(v,"getConfig",&[Token::new("key",TokenValue::Uint(AbiUint::new(key as u128,32)))])?;
 tokens.iter().find_map(|t|match &t.value{TokenValue::Uint(n)if t.name=="value0"=>Some(n.number.to_string()),_=>None}).ok_or("ADMIN_CONFIG_READ".into())
}
fn checked_owner(v:&Value)->Result<String>{
 #[cfg(test)] if let Some(key)=v.get("testOwner").and_then(Value::as_str){return Ok(key.into());}
 let account=super::account(&json!({"account":super::field(v,"account")?,"address":PM_ADDRESS}))?;
 if account.status()!=tvm_block::AccountStatus::AccStateActive{return Err("ADMIN_OWNER".into());}
 pm_pubkey_from_account(&account)
}
fn scope(v:&Value)->Result<String>{
 let owner=checked_owner(v)?;if super::field(v,"publicKey")?!=owner{return Err("ADMIN_OWNER".into());}Ok(owner)
}
pub fn owner(v:&Value)->Result<Value>{Ok(json!({"owner":checked_owner(v)?}))}
pub fn overview(v:&Value)->Result<Value>{
 let owner=scope(v)?;let mut configs=vec![];
 for key in config::keys(){configs.push(json!({"key":key,"value":read_config(v,key)?}));}
 let stats=stats::stats(|name,input|get(v,name,input))?;
 Ok(json!({"owner":owner,"configs":configs,"stats":stats}))
}
pub fn quote(v:&Value)->Result<Value>{
 let owner=scope(v)?;let key=v["key"].as_u64().and_then(|n|u32::try_from(n).ok()).filter(|k|config::keys().contains(k)).ok_or("ADMIN_CONFIG_INVALID")?;
 let value=super::field(v,"value")?;config::uint(value)?;
 let dependencies=config::dependencies(key).into_iter().map(|key|Ok(config::ConfigDependency{key,value:read_config(v,key)?})).collect::<Result<Vec<_>>>()?;
 config::validate(key,value,&dependencies)?;
 serde_json::to_value(config::AdminConfigQuote{key,old_value:read_config(v,key)?,new_value:value.into(),owner_pubkey:owner,dependencies}).map_err(super::fail)
}
pub fn review(v:&Value)->Result<Value>{
 let a:config::AdminConfigQuote=serde_json::from_value(v["current"].clone()).map_err(super::fail)?;
 let b:config::AdminConfigQuote=serde_json::from_value(v["reviewed"].clone()).map_err(super::fail)?;
 config::validate(a.key,&a.new_value,&a.dependencies)?;config::validate(b.key,&b.new_value,&b.dependencies)?;
 config::validate_review(&a,&b,super::field(v,"publicKey")?)?;Ok(json!({"valid":true}))
}

#[cfg(test)]
mod tests{use super::*;use super::config::*;use num_bigint::BigUint;include!("generated/admin-config-tests.rs");}

// All dispute pages use the same immutable PM account. No transaction is built.
pub fn notification_page(v:&Value)->Result<Value>{
 let owner=scope(v)?;let total=tok_u64(&get(v,"getTotalEvents",&[])?,"value0")?;
 if total>9_007_199_254_740_991{return Err("ADMIN_READ".into())}
 let page=v["page"].as_u64().and_then(|n|u32::try_from(n).ok()).ok_or("ADMIN_READ")?;
 let mut ids=vec![];let mut more=false;
 if let Some((range,has_more))=dispute_scan_range(total+1,page){more=has_more;for id in range.rev(){
  let meta=get(v,"getEventMeta",&[Token::new("eventId",TokenValue::Uint(AbiUint::new(id as u128,64)))])?;
  let status=tok_u8(&meta,"status")?;if !(1..=7).contains(&status){return Err("ADMIN_READ".into())}if status==4{ids.push(id.to_string());}
 }}
 Ok(json!({"owner":owner,"page":page,"hasMore":more,"total":total.to_string(),"ids":ids}))
}
pub fn notification_reserve(v:&Value)->Result<Value>{
 let owner=scope(v)?;
 let tokens=super::getter_tokens(&json!({"account":super::field(v,"reserveAccount")?,"address":NOTIFICATION_RESERVE_ADDRESS,"abi":include_str!("generated/dapp-config-abi.json"),"decodeAbi":include_str!("generated/dapp-config-abi.json"),"name":"getDetails","input":{},"now":v["now"]}))?;
 Ok(json!({"owner":owner,"reserveNano":notification_reserve_from_tokens(tokens)?.to_string()}))
}
#[cfg(test)]mod notification_tests{
 use super::*;use tvm_abi::Int as AbiInt;
 #[test]fn scan_range_covers_old_events_and_empty_history(){
  assert!(dispute_scan_range(1,0).is_none());assert_eq!(dispute_scan_range(42,0),Some((22..42,true)));assert_eq!(dispute_scan_range(42,1),Some((2..22,true)));assert_eq!(dispute_scan_range(42,2),Some((1..2,false)));assert!(dispute_scan_range(42,3).is_none());assert!(dispute_scan_range(42,u32::MAX).is_none());
 }
 #[test]fn notification_page_filters_only_disputed_status_and_checks_owner(){
  let owner="b".repeat(64);let meta=|status|json!({"creator":format!("0:{}","a".repeat(64)),"opponent":format!("0:{}","c".repeat(64)),"createdAt":"1","deadline":"2","status":status,"outcomeCount":"2","winner":"0","isPrivate":false,"inviteAccepted":false,"isPublished":false,"totalPool":"0","privatePool":"0","publicPool":"0","creatorDeposit":"0","creatorFeePercent":"0"});
  let v=json!({"testOwner":owner,"publicKey":owner,"page":0,"getters":[{"name":"getTotalEvents","input":{},"output":{"value0":"2"}},{"name":"getEventMeta","input":{"eventId":"2"},"output":meta("4")},{"name":"getEventMeta","input":{"eventId":"1"},"output":meta("3")}]});
  let out=notification_page(&v).unwrap();assert_eq!(out["ids"],json!(["2"]));assert_eq!(out["hasMore"],false);
  let mut bad=v;bad["publicKey"]=json!("f".repeat(64));assert!(notification_page(&bad).is_err());
 }
 #[test]fn reserve_uses_internal_signed_credit_and_rejects_wrong_fields(){
  let tokens=|n|vec![Token::new("data",TokenValue::Tuple(vec![Token::new("available_balance",TokenValue::Int(AbiInt::new(n,128)))]))];
  assert_eq!(notification_reserve_from_tokens(tokens(20_000_000_001i128)).unwrap(),20_000_000_001);assert_eq!(notification_reserve_from_tokens(tokens(-1i128)).unwrap(),0);assert!(notification_reserve_from_tokens(vec![]).is_err());assert!(notification_reserve_from_tokens(vec![Token::new("data",TokenValue::Uint(AbiUint::new(1u128,128)))]).is_err());
 }
}

pub fn wallets(v:&Value)->Result<Value>{let owner=scope(v)?;let wallets=wallet_names_from_tokens(get(v,"walletNamesByAddress",&[])?)?;Ok(json!({"owner":owner,"wallets":wallets}))}
pub fn events(v:&Value)->Result<Value>{
 let owner=scope(v)?;let total=tok_u64(&get(v,"getTotalEvents",&[])?,"value0")?;if total>9_007_199_254_740_991{return Err("ADMIN_READ".into())}let page=v["page"].as_u64().and_then(|n|u32::try_from(n).ok()).ok_or("ADMIN_READ")?;let mut events=vec![];let mut more=false;
 if let Some((range,has_more))=dispute_scan_range(total+1,page){more=has_more;for id in range.rev(){let input=[Token::new("eventId",TokenValue::Uint(AbiUint::new(id as u128,64)))];let meta=get(v,"getEventMeta",&input)?;let text=get(v,"getEventText",&input)?;let token=tok_u64(&get(v,"getEventToken",&input)?,"value0")?;if !(1..=3).contains(&token){return Err("ADMIN_READ".into())}events.push(json!({"id":id.to_string(),"meta":Detokenizer::detokenize_to_json_value(&meta).map_err(super::fail)?,"text":Detokenizer::detokenize_to_json_value(&text).map_err(super::fail)?,"token":token}));}}
 Ok(json!({"owner":owner,"page":page,"hasMore":more,"events":events}))
}
