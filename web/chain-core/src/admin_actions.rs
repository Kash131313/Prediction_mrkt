use num_bigint::BigUint;
// Browser controller around the original app administrative validators and receipts.
// All inputs are fixed contract calls; private signing keys never enter this module.
use super::*;
use crate::blockchain::{self,DAPP_ID,PM_ADDRESS,PM_ABI_JSON};
use tvm_abi::{Contract,Function};
use tvm_block::{Deserializable,Serializable,Message,MsgAddressInt,TrComputePhase,TransactionDescr};
use tvm_types::{SliceData,read_single_root_boc};
use std::collections::HashMap;
include!("generated/admin-addresses.rs");
const MSIG_ABI_JSON:&str=include_str!("generated/admin-msig-abi.json");
mod catalog{pub fn canonical_wallet(s:&str)->Result<String,String>{crate::blockchain::wallet_transfer::wallet_address(s)}}
fn is_zero_address(s:&str)->bool{s==format!("0:{}","0".repeat(64))}
fn make_addr_token(name:&str,s:&str)->Result<Token>{let raw=crate::blockchain::wallet_transfer::wallet_address(s)?;Ok(Token::new(name,TokenValue::Address(raw.parse::<tvm_block::MsgAddress>().map_err(crate::fail)?)))}
fn event_id_token(n:u64)->Token{Token::new("eventId",TokenValue::Uint(AbiUint::new(n as u128,64)))}
fn tok_u128(t:&[Token],name:&str)->Result<u128>{t.iter().find_map(|t|match &t.value{TokenValue::Uint(v)if t.name==name=>v.number.to_u128(),_=>None}).ok_or("ADMIN_READ".into())}
fn tok_u32(t:&[Token],name:&str)->Result<u32>{u32::try_from(tok_u128(t,name)?).map_err(crate::fail)}
fn tok_bool(t:&[Token],name:&str)->Result<bool>{t.iter().find_map(|t|match t.value{TokenValue::Bool(v)if t.name==name=>Some(v),_=>None}).ok_or("ADMIN_READ".into())}
fn tok_string(t:&[Token],name:&str)->Result<String>{t.iter().find_map(|t|match &t.value{TokenValue::String(v)if t.name==name=>Some(v.clone()),_=>None}).ok_or("ADMIN_READ".into())}
fn tok_address(t:&[Token],name:&str)->Result<String>{t.iter().find_map(|t|match &t.value{TokenValue::Address(v)if t.name==name=>Some(v.to_string()),_=>None}).ok_or("ADMIN_READ".into())}
fn token_id_str(id:u32)->Result<&'static str>{match id{1=>Ok("NACKL"),2=>Ok("SHELL"),3=>Ok("USDC"),_=>Err("ADMIN_TOKEN".into())}}
mod claims{use super::*;pub fn map_fields(t:&[Token],name:&str,id:u64)->Result<Vec<Token>>{let value=t.iter().find(|t|t.name==name).ok_or("ADMIN_READ")?;let TokenValue::Map(_,_,map)=&value.value else{return Err("ADMIN_READ".into())};let TokenValue::Tuple(fields)=map.get(&id.to_string()).ok_or("ADMIN_EVENT")? else{return Err("ADMIN_READ".into())};Ok(fields.clone())}}
pub(super) use super::config as admin_config;
mod admin_ban{include!("generated/admin-ban.rs");}
mod exchange_admin{use super::*;include!("generated/admin-exchange.rs");}
mod admin_resolution{include!("generated/admin-resolution.rs");}
mod admin_withdraw{use super::*;use num_traits::ToPrimitive;const EXCHANGE_ABI:&str=crate::exchange::EXCHANGE_ABI_JSON;const EXCHANGE_DECODE_ABI:&str=crate::exchange::EXCHANGE_DECODE_ABI_JSON;include!("generated/admin-withdraw.rs");pub(super) fn browser_custodian(a:&[Token],b:&[Token])->Result<String>{single_custodian(a,b)}}
include!("generated/admin-resolution-input.rs");
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AdminRequest{event_id:u64,refund_all:bool,pay_winners:bool,freeze_payouts:bool,winner:u8,reviewed_status:u8,body_hash:String,comment_hash:String}
#[derive(Debug,PartialEq,Serialize,Deserialize)]
#[serde(tag="state",rename_all="snake_case",deny_unknown_fields)]
enum MarketOutcome{AdminDecisionApplied{event_id:u64,refund_all:bool,pay_winners:bool,freeze_payouts:bool,winner:u8},AdminDecisionSuperseded{event_id:u64,cancelled:bool,winner:u8},AdminDecisionUnchanged{event_id:u64}}
#[derive(Debug,PartialEq)]
enum Receipt{Pending,Rejected(String),Admin(MarketOutcome)}
const MAX_OUT_MESSAGES:usize=512;
include!("generated/admin-receipt-helpers.rs");
mod config_receipt{include!("generated/admin-receipt-config.rs");}
mod ban_receipt{include!("generated/admin-receipt-ban.rs");}
mod exchange_receipt{include!("generated/admin-receipt-exchange.rs");}
mod withdraw_receipt{include!("generated/admin-receipt-withdraw.rs");}
mod resolution_receipt{include!("generated/admin-receipt-admin.rs");}
#[derive(Clone,Debug,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry{message_id:String,body_hash:String,signer:String,wallet:String,expires_at:u32,created_at:u64,time_ms:u64,kind:String,details:Value,outcome:Value}
fn getter(v:&Value,address:&str,abi:&str,decode:&str,name:&str,input:&[Token])->Result<Vec<Token>>{
 let args=Detokenizer::detokenize_to_json_value(input).map_err(crate::fail)?;
 #[cfg(test)] if let Some(rows)=v.get("getters").and_then(Value::as_array){let row=rows.iter().find(|g|g["name"]==name&&g["input"]==args&&g.get("address").and_then(Value::as_str).is_none_or(|a|a==address)).ok_or("ADMIN_READ")?;return tvm_abi::token::Tokenizer::tokenize_all_params(&Contract::load(decode.as_bytes()).map_err(crate::fail)?.function(name).map_err(crate::fail)?.outputs,&row["output"]).map_err(crate::fail);}
 crate::getter_tokens(&json!({"account":crate::field(v,"account")?,"address":address,"abi":abi,"decodeAbi":decode,"name":name,"input":args,"now":v["now"]}))
}
fn exchange_quote(v:&Value)->Result<Value>{
 let request:exchange_admin::ExchangeAdminRequest=serde_json::from_value(v["request"].clone()).map_err(crate::fail)?;exchange_admin::input(&request)?;let address=exchange_admin::address();
 let account=crate::account(&json!({"account":crate::field(v,"account")?,"address":address}))?;
 let code_hash=hex::encode(account.get_code_hash().ok_or("ADMIN_READ")?.as_slice());let actual=if let exchange_admin::ExchangeAdminRequest::Sync{token}=request{*blockchain::ecc_balances_nano(account.balance().ok_or("ADMIN_READ")?)?.get(&token).ok_or("ADMIN_READ")?}else{0};
 let mut get=|name:&str,input:&[Token]|getter(v,address,crate::exchange::EXCHANGE_ABI_JSON,crate::exchange::EXCHANGE_DECODE_ABI_JSON,name,input);
 let owner=tok_u256_key(&get("getOwnerPubkey",&[])?,"value0")?;let before=exchange_admin::before(&request,actual,&mut get)?;
 let q=exchange_admin::ExchangeAdminQuote{request,before,owner_pubkey:owner,code_hash};if !exchange_admin::valid_quote(&q){return Err("ADMIN_READ".into())}serde_json::to_value(q).map_err(crate::fail)
}
fn tok_u256_key(t:&[Token],name:&str)->Result<String>{let n=t.iter().find_map(|t|match &t.value{TokenValue::Uint(v)if t.name==name&&v.number.bits()<=256&&v.number!=num_bigint::BigUint::from(0u8)=>Some(v.number.clone()),_=>None}).ok_or("ADMIN_OWNER")?;Ok(format!("{n:064x}"))}
fn withdraw_quote(v:&Value)->Result<Value>{
 let r=&v["request"];let source=crate::field(r,"source")?;let src=admin_withdraw::source(source)?;let token=crate::field(r,"token")?;let token_id=admin_withdraw::token_id(token)?;let raw=crate::field(r,"amount")?;let n=admin_withdraw::amount(raw)?;if n==0||source=="exchange"&&token_id==0{return Err("WITHDRAW_UNSUPPORTED".into())}let dest=admin_withdraw::address(crate::field(r,"dest")?)?;if dest==src{return Err("WITHDRAW_ADDRESS".into())}
 let account=crate::account(&json!({"account":crate::field(v,"account")?,"address":src}))?;let recipient=crate::account(&json!({"account":crate::field(v,"recipientAccount")?,"address":dest}))?;
 let source_code_hash=hex::encode(account.get_code_hash().ok_or("WITHDRAW_READ")?.as_slice());let recipient_code_hash=hex::encode(recipient.get_code_hash().ok_or("WITHDRAW_RECIPIENT")?.as_slice());let b=account.balance().ok_or("WITHDRAW_READ")?;let actual=if token_id==0{b.grams.as_u128()}else{*blockchain::ecc_balances_nano(b)?.get(&token_id).ok_or("WITHDRAW_READ")?};
 let attached=if source=="msig"&&token_id>0{admin_withdraw::ATTACHED_NATIVE}else{0};let spend=if token_id==0{n}else{attached};if n>actual||spend.checked_add(admin_withdraw::NATIVE_RESERVE).is_none_or(|n|n>b.grams.as_u128()){return Err("WITHDRAW_BALANCE".into())}
 let(abi,decode,_)=admin_withdraw::abi(source);let get=|name:&str,input:&[Token]|getter(v,src,abi,decode,name,input);let owner=if source=="exchange"{tok_u256_key(&get("getOwnerPubkey",&[])?,"value0")?}else{admin_withdraw::browser_custodian(&get("getParameters",&[])?,&get("getCustodians",&[])?)?};
 let available=if source=="exchange"{actual.min(tok_u128(&get("getPoolBalance",&[Token::new("tokenId",TokenValue::Uint(AbiUint::new(token_id as u128,32)))])?,"value0")?)}else{actual};if n>available{return Err("WITHDRAW_BALANCE".into())}
 serde_json::to_value(admin_withdraw::WithdrawQuote{source:source.into(),token:token.into(),amount:raw.into(),dest,attached_native:attached.to_string(),available:available.to_string(),owner_pubkey:owner,source_code_hash,recipient_code_hash}).map_err(crate::fail)
}
pub(crate) fn quote(v:&Value)->Result<Value>{
 let kind=crate::field(v,"kind")?;let now=v["now"].as_u64().filter(|n|*n>0&&*n<=u32::MAX as u64-120).ok_or("ADMIN_TIME")?;
 let q=match kind{
 "config"=>super::quote(v)?,
 "ban"=>{let owner=super::scope(v)?;let r:admin_ban::BanRequest=serde_json::from_value(v["request"].clone()).map_err(crate::fail)?;serde_json::to_value(admin_ban::quote_from_snapshot(&r,owner,|n,i|super::get(v,n,i))?).map_err(crate::fail)?},
 "resolution"=>{let owner=super::scope(v)?;let p:admin_resolution::AdminResolvePayload=serde_json::from_value(v["request"].clone()).map_err(crate::fail)?;let q=admin_resolution::quote_from_snapshot(p.event_id,owner,now,|n,i|super::get(v,n,i))?;admin_resolution::validate_payload(&p,&q)?;serde_json::to_value(q).map_err(crate::fail)?},
 "exchange"=>exchange_quote(v)?,"withdraw"=>withdraw_quote(v)?,_=>return Err("ADMIN_ACTION".into())};
 if !matches!(kind,"exchange"|"withdraw")&&q["owner_pubkey"].as_str()!=Some(crate::field(v,"publicKey")?){return Err("ADMIN_OWNER".into())}Ok(q)
}
fn call(kind:&str,request:&Value,q:&Value)->Result<(String,&'static str,Vec<Token>,String,Value)>{
 let owner=crate::field(q,"owner_pubkey")?.to_owned();let (address,abi,method,input,details)=match kind{
 "config"=>{let q:admin_config::AdminConfigQuote=serde_json::from_value(q.clone()).map_err(crate::fail)?;admin_config::validate(q.key,&q.new_value,&q.dependencies)?;if q.new_value==q.old_value{return Err("ADMIN_CONFIG_UNCHANGED".into())}(PM_ADDRESS,PM_ABI_JSON,"setConfig",vec![Token::new("key",TokenValue::Uint(AbiUint::new(q.key as u128,32))),Token::new("value",TokenValue::Uint(AbiUint{number:admin_config::uint(&q.new_value)?,size:256}))],json!({"key":q.key,"old_value":q.old_value,"new_value":q.new_value}))},
 "ban"=>{let q:admin_ban::BanQuote=serde_json::from_value(q.clone()).map_err(crate::fail)?;let r=admin_ban::request(&q.request)?;if admin_ban::intent(&r)!=q.intent{return Err("ADMIN_INVALID".into())}let(method,input)=admin_ban::input(&r)?;(PM_ADDRESS,PM_ABI_JSON,method,input,json!({"intent":q.intent,"previous":q.previous}))},
 "resolution"=>{let q:admin_resolution::AdminResolutionQuote=serde_json::from_value(q.clone()).map_err(crate::fail)?;let p:admin_resolution::AdminResolvePayload=serde_json::from_value(request.clone()).map_err(crate::fail)?;admin_resolution::validate_payload(&p,&q)?;use sha2::{Digest,Sha256};(PM_ADDRESS,PM_ABI_JSON,"adminResolve",resolution_input(&p),json!({"event_id":p.event_id,"refund_all":p.refund_all,"pay_winners":p.pay_winners,"freeze_payouts":p.freeze_payouts,"winner":p.winner,"reviewed_status":q.status,"comment_hash":hex::encode(Sha256::digest(p.comment.as_bytes()))}))},
 "exchange"=>{let q:exchange_admin::ExchangeAdminQuote=serde_json::from_value(q.clone()).map_err(crate::fail)?;if !exchange_admin::valid_quote(&q){return Err("ADMIN_INVALID".into())}let(m,i)=exchange_admin::input(&q.request)?;(exchange_admin::address(),crate::exchange::EXCHANGE_ABI_JSON,m,i,serde_json::to_value(q).map_err(crate::fail)?)},
 "withdraw"=>{let q:admin_withdraw::WithdrawQuote=serde_json::from_value(q.clone()).map_err(crate::fail)?;let(a,_,m)=admin_withdraw::abi(&q.source);(admin_withdraw::source(&q.source)?,a,m,admin_withdraw::input(&q)?,serde_json::to_value(q).map_err(crate::fail)?)},_=>return Err("ADMIN_ACTION".into())};
 Ok((address.into(),abi,input,method.into(),json!({"owner":owner,"details":details})))
}
fn unsigned(v:&Value)->Result<(Entry,tvm_types::BuilderData,Vec<u8>,&'static str)>{
 let kind=crate::field(v,"kind")?;let current=quote(v)?;if current!=v["reviewed"]{return Err("ADMIN_CHANGED".into())}
 let(address,abi,input,method,details)=call(kind,&v["request"],&current)?;let signer=crate::field(v,"publicKey")?.to_owned();if current["owner_pubkey"]!=signer{return Err("ADMIN_OWNER".into())}let key:[u8;32]=hex::decode(&signer).map_err(crate::fail)?.try_into().map_err(|_|"ADMIN_OWNER")?;
 let now_ms=v["nowMs"].as_u64().filter(|n|*n/1000==v["now"].as_u64().unwrap_or(0)).ok_or("ADMIN_TIME")?;let expires_at=u32::try_from(now_ms/1000+30).map_err(crate::fail)?;let mut h=HashMap::new();h.insert("pubkey".into(),TokenValue::PublicKey(Some(key)));h.insert("time".into(),TokenValue::Time(now_ms));h.insert("expire".into(),TokenValue::Expire(expires_at));let c=Contract::load(abi.as_bytes()).map_err(crate::fail)?;let(body,hash)=c.function(&method).map_err(crate::fail)?.create_unsigned_call(&h,&input,false,true,Some(address.parse().map_err(crate::fail)?)).map_err(crate::fail)?;
 Ok((Entry{message_id:String::new(),body_hash:String::new(),signer,wallet:address,expires_at,created_at:now_ms/1000,time_ms:now_ms,kind:kind.into(),details:details["details"].clone(),outcome:json!({"state":"pending"})},body,hash.to_vec(),abi))
}
pub(crate) fn prepare(v:&Value)->Result<Value>{let(e,_,hash,_)=unsigned(v)?;Ok(json!({"hashToSign":hex::encode(hash),"expiresAt":e.expires_at}))}
pub(crate) fn attach(v:&Value)->Result<Value>{
 let(mut e,body,hash,abi)=unsigned(v)?;let key:[u8;32]=hex::decode(&e.signer).map_err(crate::fail)?.try_into().map_err(|_|"ADMIN_OWNER")?;let sig:[u8;64]=hex::decode(crate::field(v,"signature")?).map_err(crate::fail)?.try_into().map_err(|_|"INVALID_SIGNATURE")?;ed25519_dalek::VerifyingKey::from_bytes(&key).map_err(crate::fail)?.verify_strict(&hash,&ed25519_dalek::Signature::from_bytes(&sig)).map_err(|_|"INVALID_SIGNATURE")?;
 let c=Contract::load(abi.as_bytes()).map_err(crate::fail)?;let body=Function::fill_sign(c.version(),Some(&sig),Some(&key),body).map_err(crate::fail)?.into_cell().map_err(crate::fail)?;e.body_hash=hex::encode(body.repr_hash().as_slice());let mut msg=Message::with_ext_in_header(tvm_block::ExternalInboundMessageHeader{dst:e.wallet.parse().map_err(crate::fail)?,..Default::default()});msg.set_body(SliceData::load_cell(body).map_err(crate::fail)?);let cell=msg.serialize().map_err(crate::fail)?;e.message_id=hex::encode(cell.repr_hash().as_slice());Ok(json!({"entry":e,"body":blockchain::b64_encode(&tvm_types::write_boc(&cell).map_err(crate::fail)?)}))
}
fn original(e:&Entry)->Value{let mut v=e.details.clone();if e.kind=="exchange"||e.kind=="withdraw"{v=json!({"quote":v});}for(k,value)in[("message_id",json!(e.message_id)),("body_hash",json!(e.body_hash)),("signer",json!(e.signer)),("expires_at",json!(e.expires_at)),("created_at",json!(e.created_at)),("outcome",if e.kind=="exchange"{json!("pending")}else{json!({"state":"pending"})})]{v[k]=value;}v}
fn entry(v:&Value)->Result<Entry>{let e:Entry=serde_json::from_value(v["entry"].clone()).map_err(|_|"ADMIN_JOURNAL")?;
 if [&e.message_id,&e.body_hash,&e.signer].iter().any(|s|hash(s).is_none()||*s==&"0".repeat(64)||s.to_ascii_lowercase()!=**s)||e.created_at==0||e.time_ms/1000!=e.created_at||e.expires_at as u64!=e.created_at+30||!matches!(e.outcome["state"].as_str(),Some("pending"|"not_executed"|"rejected"|"applied"|"applied_after_change"|"config_applied"|"config_applied_after_change"|"ban_applied"|"delivered"|"admin_decision_applied"|"admin_decision_superseded"|"admin_decision_unchanged")){return Err("ADMIN_JOURNAL".into())}
 let original=original(&e);let wallet=match e.kind.as_str(){
 "config"=>{let q:admin_config::ConfigOperation=serde_json::from_value(original).map_err(|_|"ADMIN_JOURNAL")?;if !admin_config::keys().contains(&q.key)||admin_config::uint(&q.old_value).is_err()||admin_config::uint(&q.new_value).is_err()||q.old_value==q.new_value{return Err("ADMIN_JOURNAL".into())}PM_ADDRESS},
 "ban"=>{let q:admin_ban::BanOperation=serde_json::from_value(original).map_err(|_|"ADMIN_JOURNAL")?;if !admin_ban::valid_entry(&q){return Err("ADMIN_JOURNAL".into())}PM_ADDRESS},
 "resolution"=>{let mut details=e.details.clone();details["body_hash"]=json!(e.body_hash);let q:AdminRequest=serde_json::from_value(details).map_err(|_|"ADMIN_JOURNAL")?;if q.event_id==0||![3,4,7].contains(&q.reviewed_status)||[q.refund_all,q.pay_winners,q.freeze_payouts].into_iter().filter(|b|*b).count()!=1||q.pay_winners&&![1,2].contains(&q.winner)||hash(&q.comment_hash).is_none(){return Err("ADMIN_JOURNAL".into())}PM_ADDRESS},
 "exchange"=>{let q:exchange_admin::ExchangeAdminOperation=serde_json::from_value(original).map_err(|_|"ADMIN_JOURNAL")?;if !exchange_admin::valid_entry(&q){return Err("ADMIN_JOURNAL".into())}exchange_admin::address()},
 "withdraw"=>{let q:admin_withdraw::WithdrawOperation=serde_json::from_value(original).map_err(|_|"ADMIN_JOURNAL")?;if !admin_withdraw::valid_entry(&q){return Err("ADMIN_JOURNAL".into())}admin_withdraw::source(&q.quote.source)?},_=>return Err("ADMIN_JOURNAL".into())};if e.wallet!=wallet{return Err("ADMIN_JOURNAL".into())}validate_outcome(&e)?;Ok(e)
}
fn validate_outcome(e:&Entry)->Result<()>{
 let state=e.outcome["state"].as_str().ok_or("ADMIN_JOURNAL")?;if matches!(state,"pending"|"rejected"|"not_executed"){if e.outcome.as_object().is_none_or(|o|o.len()!=1){return Err("ADMIN_JOURNAL".into())}return Ok(())}
 let ok=match e.kind.as_str(){
 "config"=>{let outcome:admin_config::ConfigOutcome=serde_json::from_value(e.outcome.clone()).map_err(|_|"ADMIN_JOURNAL")?;match outcome{admin_config::ConfigOutcome::ConfigApplied{key,old_value,new_value}|admin_config::ConfigOutcome::ConfigAppliedAfterChange{key,old_value,new_value}=>e.details["key"]==key&&e.details["new_value"]==new_value&&admin_config::uint(&old_value).is_ok(),_=>false}},
 "ban"=>{let outcome:admin_ban::BanOutcome=serde_json::from_value(e.outcome.clone()).map_err(|_|"ADMIN_JOURNAL")?;match outcome{admin_ban::BanOutcome::BanApplied{temp_ban_until,permanent}=>e.details["intent"]["permanent"]==permanent&&if e.details["intent"]["days"]==0{temp_ban_until==0}else{temp_ban_until>0},_=>false}},
 "withdraw"=>{let outcome:admin_withdraw::WithdrawOutcome=serde_json::from_value(e.outcome.clone()).map_err(|_|"ADMIN_JOURNAL")?;match outcome{admin_withdraw::WithdrawOutcome::Delivered{payment_id}=>hash(&payment_id).is_some()&&payment_id!=e.message_id,_=>false}},
 "exchange"=>e.outcome.as_object().is_some_and(|o|o.len()==1)&&matches!(state,"applied"|"applied_after_change"),
 "resolution"=>{let outcome:MarketOutcome=serde_json::from_value(e.outcome.clone()).map_err(|_|"ADMIN_JOURNAL")?;match outcome{MarketOutcome::AdminDecisionApplied{event_id,refund_all,pay_winners,freeze_payouts,winner}=>e.details["event_id"]==event_id&&e.details["refund_all"]==refund_all&&e.details["pay_winners"]==pay_winners&&e.details["freeze_payouts"]==freeze_payouts&&e.details["winner"]==winner,MarketOutcome::AdminDecisionUnchanged{event_id}=>e.details["event_id"]==event_id,MarketOutcome::AdminDecisionSuperseded{event_id,cancelled,winner}=>e.details["event_id"]==event_id&&if cancelled{e.details["reviewed_status"]==4&&winner==0}else{e.details["reviewed_status"]==3&&[1,2].contains(&winner)}}},_=>false};if !ok{return Err("ADMIN_JOURNAL".into())}Ok(())
}
pub(crate) fn validate(v:&Value)->Result<Value>{let e=entry(v)?;serde_json::to_value(e).map_err(crate::fail)}
// Derive every metadata field from hash-checked message/transaction BOCs. The
// original app receipt code never receives unverified GraphQL metadata.
fn normalized(v:&Value)->Result<Value>{
 let cell=crate::transfer::checked_cell(v)?;let msg=Message::construct_from_cell(cell.clone()).map_err(crate::fail)?;let id=hex::encode(cell.repr_hash().as_slice());let mut out=json!({"id":id,"boc":v["boc"],"src":msg.src_ref().map(ToString::to_string),"dst":msg.dst_ref().map(ToString::to_string),"msg_type":if msg.is_internal(){0}else if msg.is_inbound_external(){1}else{2},"body":msg.body().map(|b|blockchain::b64_encode(&tvm_types::write_boc(&b.into_cell()).unwrap_or_default()))});
 if let Some(h)=msg.int_header(){out["value"]=json!(h.value.grams.as_u128().to_string());out["value_other"]=json!(blockchain::ecc_balances_nano(&h.value)?.iter().map(|(id,value)|json!({"currency":id,"value":value.to_string()})).collect::<Vec<_>>());}
 if !v["dst_transaction"].is_null(){let dst=msg.dst_ref().ok_or("ADMIN_PROOF")?.to_string();let t=crate::transfer::tx(&v["dst_transaction"],&cell,&dst)?;let TransactionDescr::Ordinary(d)=t.read_description().map_err(crate::fail)? else{return Err("ADMIN_PROOF".into())};let mut ids=vec![];t.out_msgs.iterate_slices(|mut s|{if ids.len()>=MAX_OUT_MESSAGES{return Err(tvm_types::error!("ADMIN_PROOF"))}ids.push(hex::encode(s.checked_drain_reference()?.repr_hash().as_slice()));Ok(true)}).map_err(crate::fail)?;
 let success=matches!(&d.compute_ph,TrComputePhase::Vm(vm)if vm.success)&&d.action.as_ref().is_none_or(|a|a.success&&a.valid&&a.result_code==0);out["dst_transaction"]=json!({"id":v["dst_transaction"]["id"],"account_addr":dst,"in_msg":id,"status_name":"Finalized","aborted":d.aborted,"compute":{"success":success},"out_msgs":ids});}
 Ok(out)
}
fn checked_root(v:&Value,e:&Entry)->Result<Value>{let n=normalized(&v["message"])?;if n["id"]!=e.message_id||n["dst"]!=e.wallet||n["msg_type"]!=1{return Err("ADMIN_PROOF".into())}let cell=crate::transfer::checked_cell(&v["message"])?;let msg=Message::construct_from_cell(cell).map_err(crate::fail)?;let body=msg.body().ok_or("ADMIN_PROOF")?;if hex::encode(body.clone().into_cell().repr_hash().as_slice())!=e.body_hash{return Err("ADMIN_PROOF".into())}let abi=if e.kind=="exchange"{crate::exchange::EXCHANGE_ABI_JSON}else if e.kind=="withdraw"{admin_withdraw::abi(crate::field(&e.details,"source")?).0}else{PM_ABI_JSON};let abi=Contract::load(abi.as_bytes()).map_err(crate::fail)?;let(headers,_,_)=Function::decode_header(abi.version(),body.clone(),abi.header(),false).map_err(crate::fail)?;let key=headers.iter().find_map(|t|match &t.value{TokenValue::PublicKey(Some(k))if t.name=="pubkey"=>Some(*k),_=>None}).ok_or("ADMIN_PROOF")?;if hex::encode(key)!=e.signer||!headers.iter().any(|t|t.name=="expire"&&t.value==TokenValue::Expire(e.expires_at))||!headers.iter().any(|t|t.name=="time"&&t.value==TokenValue::Time(e.time_ms)){return Err("ADMIN_PROOF".into())}let(signature,data)=Function::get_signature_data(abi.version(),body,Some(e.wallet.parse().map_err(crate::fail)?)).map_err(crate::fail)?;ed25519_dalek::VerifyingKey::from_bytes(&key).map_err(crate::fail)?.verify_strict(&data,&ed25519_dalek::Signature::from_slice(&signature).map_err(crate::fail)?).map_err(|_|"ADMIN_PROOF")?;Ok(n)}
pub(crate) fn proof_plan(v:&Value)->Result<Value>{let e=entry(v)?;let root=checked_root(v,&e)?;Ok(json!({"ids":outgoing(&root).unwrap_or_default(),"finalized":!root["dst_transaction"].is_null()}))}
fn ready<F:std::future::Future>(future:F)->Result<F::Output>{let mut future=std::pin::pin!(future);let mut context=std::task::Context::from_waker(std::task::Waker::noop());match future.as_mut().poll(&mut context){std::task::Poll::Ready(v)=>Ok(v),_=>Err("ADMIN_PROOF".into())}}
pub(crate) fn receipt(v:&Value)->Result<Value>{let mut e=entry(v)?;if e.outcome["state"]!="pending"{return serde_json::to_value(e).map_err(crate::fail)}let root=checked_root(v,&e)?;let supplied=v["messages"].as_array().ok_or("ADMIN_PROOF")?;if supplied.len()>MAX_OUT_MESSAGES{return Err("ADMIN_PROOF".into())}let expected=outgoing(&root).unwrap_or_default();let mut seen=std::collections::HashSet::new();let mut values=vec![root];for raw in supplied{if raw.is_null(){continue}let normalized=normalized(raw)?;let id=crate::field(&normalized,"id")?.to_owned();if !expected.contains(&id)||!seen.insert(id){return Err("ADMIN_PROOF".into())}values.push(normalized);}let fetch=|ids:Vec<String>|{std::future::ready(Ok::<Vec<Value>,String>(ids.iter().map(|id|values.iter().find(|v|v["id"]==*id).cloned().unwrap_or(Value::Null)).collect()))};let o=original(&e);
 let result=match e.kind.as_str(){
 "config"=>{let q:admin_config::ConfigOperation=serde_json::from_value(o).map_err(crate::fail)?;ready(config_receipt::receipt_with(&e.message_id,q.key,&q.new_value,Some(&q),fetch))??.map(serde_json::to_value).transpose().map_err(crate::fail)?},
 "ban"=>{let q:admin_ban::BanOperation=serde_json::from_value(o).map_err(crate::fail)?;ready(ban_receipt::receipt_with(&q,fetch))??.map(serde_json::to_value).transpose().map_err(crate::fail)?},
 "exchange"=>{let q:exchange_admin::ExchangeAdminOperation=serde_json::from_value(o).map_err(crate::fail)?;ready(exchange_receipt::receipt_with(&q,fetch))??.map(|o|json!({"state":serde_json::to_value(o).unwrap()}))},
 "withdraw"=>{let q:admin_withdraw::WithdrawOperation=serde_json::from_value(o).map_err(crate::fail)?;ready(withdraw_receipt::receipt_with(&q,fetch))??.map(serde_json::to_value).transpose().map_err(crate::fail)?},
 "resolution"=>{let mut d=e.details.clone();d["body_hash"]=json!(e.body_hash);let q:AdminRequest=serde_json::from_value(d).map_err(crate::fail)?;match ready(resolution_receipt::receipt_with(&e.message_id,&q,fetch))??{Receipt::Pending=>None,Receipt::Rejected(_)=>Some(json!({"state":"rejected"})),Receipt::Admin(result)=>Some(serde_json::to_value(result).map_err(crate::fail)?) }},_=>return Err("ADMIN_ACTION".into())};if let Some(result)=result{e.outcome=result;}serde_json::to_value(e).map_err(crate::fail)
}
#[cfg(test)]
#[path="admin_actions_tests.rs"]
mod tests;

pub(crate) fn history(v:&Value)->Result<Value>{let mut e=entry(v)?;if v["dapp"]!=DAPP_ID||e.outcome["state"]!="pending"{return Err("ADMIN_PROOF".into())}let proof=crate::transfer::history_probe(v,&e.wallet,&e.message_id,e.created_at,e.expires_at)?;if proof["state"]=="absent"{e.outcome=json!({"state":"not_executed"});return Ok(json!({"state":"absent","entry":e}))}Ok(proof)}
