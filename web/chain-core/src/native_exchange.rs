//! Browser adapter for the unchanged original exchange calculations and validation.
//! No signing keys, networking or payment submission.
use serde::{Deserialize,Serialize};
use serde_json::{json,Value};
use num_bigint::BigUint;
use tvm_abi::{Token,TokenValue,Uint as AbiUint,token::Detokenizer};
use crate::blockchain::wallet_transfer as transfer;
type Result<T,E=String>=std::result::Result<T,E>;
pub(crate) mod exchange {
 use super::*;
 use num_traits::ToPrimitive;
 use tvm_abi::{Contract,Function};
 use tvm_block::{MsgAddress,MsgAddressInt};
 use crate::blockchain::{TOKEN_NACKL,TOKEN_SHELL,TOKEN_USDC};
 pub const EXCHANGE_VAULT_ADDRESS:&str="0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94";
 pub fn exchange_vault_address()->&'static str{EXCHANGE_VAULT_ADDRESS}
 pub const EXCHANGE_ABI_JSON:&str=include_str!("generated/exchange-abi.json");
 pub const EXCHANGE_DECODE_ABI_JSON:&str=include_str!("generated/exchange-decode-abi.json");
 include!("generated/exchange-helpers.rs");
 pub(super) fn u128_value(t:&[Token],key:&str)->Result<u128>{tok_u128(t,key)}
 pub(super) fn bool_value(t:&[Token],key:&str)->Result<bool>{tok_bool(t,key)}
}
use exchange::{parse_address,exchange_vault_address as vault};
fn tok_u128(t:&[Token],key:&str)->Result<u128>{exchange::u128_value(t,key)}
fn tok_bool(t:&[Token],key:&str)->Result<bool>{exchange::bool_value(t,key)}
include!("generated/exchange-types.rs");
include!("generated/exchange-review.rs");
include!("generated/exchange-input.rs");
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Balances{nackl:String,shell:String,usdc:String,vmshell:String}
include!("generated/exchange-calculation.rs");
fn clock(v:&Value)->Result<u64>{v["now"].as_u64().filter(|n|*n>0&&*n<=u32::MAX as u64-120).ok_or("EXCHANGE_TIME".into())}
fn get(v:&Value,name:&str,input:&[Token],wallet:bool,missing:&mut Option<Value>)->Result<Vec<Token>>{
 let input=Detokenizer::detokenize_to_json_value(input).map_err(super::fail)?;
 let abi=if wallet{super::field(v,"walletAbi")?}else{exchange::EXCHANGE_ABI_JSON};
 let decode=if wallet{abi}else{exchange::EXCHANGE_DECODE_ABI_JSON};
 // Test snapshots are available only in native tests. Production always executes
 // the deployed code from the supplied immutable account, never JSON getters.
 #[cfg(test)]
 if let Some(rows)=v.get("getters").and_then(Value::as_array){
  if let Some(g)=rows.iter().find(|g|g["name"]==name&&g["input"]==input&&g["wallet"].as_bool().unwrap_or(false)==wallet){
   let c=tvm_abi::Contract::load(decode.as_bytes()).map_err(super::fail)?;
   return tvm_abi::token::Tokenizer::tokenize_all_params(&c.function(name).map_err(super::fail)?.outputs,&g["output"]).map_err(super::fail);
  }
  *missing=Some(json!({"name":name,"input":input,"wallet":wallet}));return Err("EXCHANGE_GETTER_MISSING".into());
 }
 let _=missing;
 let address=if wallet{super::field(v,"wallet")?}else{vault()};
 let account=super::field(v,if wallet{"walletAccount"}else{"account"})?;
 super::getter_tokens(&json!({"account":account,"address":address,"abi":abi,"decodeAbi":decode,"name":name,"input":input,"now":clock(v)?}))
}
fn pair(from:&str,to:&str)->Result<Vec<Token>>{
 if from==to||!["NACKL","SHELL","USDC"].contains(&from)||!["NACKL","SHELL","USDC"].contains(&to){return Err("EXCHANGE_PAIR".into());}
 Ok(vec![Token::new("fromToken",TokenValue::Uint(AbiUint::new(exchange::token_id(from)? as u128,32))),Token::new("toToken",TokenValue::Uint(AbiUint::new(exchange::token_id(to)? as u128,32)))])
}
pub fn rates(v:&Value)->Result<Value>{
 clock(v)?;let mut rows=vec![];let mut missing=None;
 for from in ["NACKL","SHELL","USDC"]{for to in ["NACKL","SHELL","USDC"]{
  if from==to{continue;}
  let tokens=get(v,"getPairConfig",&pair(from,to)?,false,&mut missing)?;
  rows.push(json!({"from_token":from,"to_token":to,"enabled":tok_bool(&tokens,"enabled")?,"rate_num":tok_u128(&tokens,"rateNum")?.to_string(),"rate_den":tok_u128(&tokens,"rateDen")?.to_string(),"min_amount_nano":tok_u128(&tokens,"minAmount")?.to_string(),"max_amount_nano":tok_u128(&tokens,"maxAmount")?.to_string()}));
 }}Ok(json!(rows))
}
pub fn preview(v:&Value)->Result<Value>{
 let now=clock(v)?;
 let wallet=transfer::wallet_address(super::field(v,"wallet")?)?;
 if wallet!=super::field(v,"wallet")?{return Err("EXCHANGE_WALLET".into());}
 let from=super::field(v,"from")?;let to=super::field(v,"to")?;
 let n=units(super::field(v,"amount")?)?;
 let args=pair(from,to)?;let mut av=args.clone();av.push(Token::new("amountIn",TokenValue::Uint(AbiUint::new(n,128))));
 let mut missing=None;
 let cfg=get(v,"getPairConfig",&args,false,&mut missing)?;
 let avail=get(v,"getExchangeAvailability",&av,false,&mut missing)?;
 let paused=tok_bool(&get(v,"paused",&[],false,&mut missing)?,"paused")?;
 let code=code_hash(v)?;
 let value=if tok_bool(&avail,"canExchange")?{subsidized_forward_value(&code)?}else{0};
 let b:Balances=serde_json::from_value(v["balances"].clone()).map_err(super::fail)?;
 for value in [&b.nackl,&b.shell,&b.usdc,&b.vmshell]{units(value)?;}
 let result=calculate(wallet,from,to,n,cfg,avail,paused,value,b,now,|payload|{
  let t=get(v,"estimateExecuteGas",&[Token::new("payload",TokenValue::Cell(payload))],true,&mut missing)?;
  tok_u128(&t,"value0")
 })?;
 serde_json::to_value(result).map_err(super::fail)
}
fn code_hash(v:&Value)->Result<String>{
 #[cfg(test)] if let Some(s)=v.get("testCodeHash").and_then(Value::as_str){return Ok(s.into());}
 let a=super::account(&json!({"account":super::field(v,"account")?,"address":vault()}))?;
 Ok(hex::encode(a.get_code_hash().ok_or("EXCHANGE_READ")?.as_slice()))
}
pub fn review(v:&Value)->Result<Value>{
 let reviewed:Quote=serde_json::from_value(v["reviewed"].clone()).map_err(super::fail)?;
 let current:Quote=serde_json::from_value(v["current"].clone()).map_err(super::fail)?;
 compare(&reviewed,&current,clock(v)?)?;Ok(json!({"valid":true}))
}
const PN_ABI_JSON:&str=include_str!("generated/exchange-wallet-abi.json");
mod proof {
 use super::*;
 use crate::blockchain::{wallet_transfer,b64_decode};
 use tvm_block::{Message,Transaction,Deserializable};
 use tvm_abi::{Contract,Function};
 use tvm_types::{read_single_root_boc,SliceData};
 include!("generated/exchange-proof-helpers.rs");
}
mod receipt_native {
 use super::*;
 use crate::native_exchange as swap;
 use crate::blockchain::{wallet_transfer,ecc_balances_nano};
 use tvm_block::{Message,Transaction,TrComputePhase,TransactionDescr,Deserializable};
 use crate::native_exchange::proof::{cell,digest_id,signed_input,tx};
 include!("generated/exchange-receipt.rs");
}
// The native async parser receives only immediately ready cache lookups. One
// poll is sufficient; this executor never spins, blocks or performs network IO.
fn ready<T>(future:impl std::future::Future<Output=T>)->Result<T>{
 struct NoWake;impl std::task::Wake for NoWake{fn wake(self:std::sync::Arc<Self>){}}
 let w=std::task::Waker::from(std::sync::Arc::new(NoWake));let mut c=std::task::Context::from_waker(&w);
 match std::pin::pin!(future).as_mut().poll(&mut c){std::task::Poll::Ready(v)=>Ok(v),_=>Err("EXCHANGE_ASYNC_BOUNDARY".into())}
}
pub fn receipt(v:&Value)->Result<Value>{
 let e=browser_entry(&v["entry"])?;
 if !valid_entry(&e)||e.outcome!=Outcome::Pending{return Err("EXCHANGE_JOURNAL".into());}
 let messages=v["messages"].as_array().filter(|a|a.len()<=16).ok_or("EXCHANGE_MESSAGES")?;
 let mut need=vec![];
 let update=ready(receipt_native::receipt_with(&e,|ids|{
  let values=ids.iter().map(|id|{
   // Exact one indexed record per digest; ambiguous cache must fail closed.
   let matches=messages.iter().filter(|m|proof::digest_id(m)==Some(id.as_str())).collect::<Vec<_>>();
   if matches.is_empty(){need.push(id.clone());Value::Null}
   else if matches.len()==1{matches[0].clone()}else{Value::Null}
  }).collect();std::future::ready(Ok(values))
 }))??;
 Ok(json!({"entry":journal(&update.unwrap_or(e))?,"need":need}))
}
fn draft(v:&Value)->Result<(Operation,u64)>{
 let q:Quote=serde_json::from_value(v["quote"].clone()).map_err(super::fail)?;
 let now=v["nowMs"].as_u64().filter(|n|*n>0&&*n<=u32::MAX as u64*1000-120000).ok_or("EXCHANGE_TIME")?;
 if !valid_quote(&q)||now/1000>=q.expires_at||q.expires_at-now/1000>transfer::REVIEW_SECONDS{return Err("EXCHANGE_EXPIRED".into());}
 let signer=super::field(v,"publicKey")?;
 if !transfer::hash(signer)||signer=="0".repeat(64){return Err("EXCHANGE_WALLET".into());}
 Ok((Operation{message_id:String::new(),body_hash:String::new(),signer:signer.into(),quote:q,created_at:now/1000,expires_at:(now/1000+30)as u32,outcome:Outcome::Pending,received_nano:None,receipt_id:None},now))
}
fn unsigned(e:&Operation,now:u64)->Result<(tvm_types::BuilderData,Vec<u8>)>{
 use tvm_abi::Contract;
 let abi=Contract::load(PN_ABI_JSON.as_bytes()).map_err(super::fail)?;
 let public:[u8;32]=hex::decode(&e.signer).map_err(super::fail)?.try_into().map_err(|_|"EXCHANGE_WALLET")?;
 let headers=std::collections::HashMap::from([("pubkey".into(),TokenValue::PublicKey(Some(public))),("time".into(),TokenValue::Time(now)),("expire".into(),TokenValue::Expire(e.expires_at))]);
 let (body,hash)=abi.function("execute").map_err(super::fail)?.create_unsigned_call(&headers,&input(&e.quote)?,false,true,Some(e.quote.wallet.parse().map_err(super::fail)?)).map_err(super::fail)?;
 Ok((body,hash.to_vec()))
}
pub fn prepare(v:&Value)->Result<Value>{let(e,now)=draft(v)?;let(_,hash)=unsigned(&e,now)?;Ok(json!({"hashToSign":hex::encode(hash),"expiresAt":e.expires_at}))}
pub fn attach(v:&Value)->Result<Value>{
 use tvm_block::{Message,ExternalInboundMessageHeader,Serializable};use tvm_types::{SliceData,write_boc};
 use base64::{engine::general_purpose::STANDARD,Engine as _};
 let(mut e,now)=draft(v)?;let(body,hash)=unsigned(&e,now)?;
 let key:[u8;32]=hex::decode(&e.signer).map_err(super::fail)?.try_into().map_err(|_|"EXCHANGE_WALLET")?;
 let signature:[u8;64]=hex::decode(super::field(v,"signature")?).map_err(super::fail)?.try_into().map_err(|_|"EXCHANGE_SIGNATURE")?;
 ed25519_dalek::VerifyingKey::from_bytes(&key).map_err(super::fail)?.verify_strict(&hash,&ed25519_dalek::Signature::from_bytes(&signature)).map_err(|_|"EXCHANGE_SIGNATURE")?;
 let abi=tvm_abi::Contract::load(PN_ABI_JSON.as_bytes()).map_err(super::fail)?;
 let body=tvm_abi::Function::fill_sign(abi.version(),Some(&signature),Some(&key),body).map_err(super::fail)?.into_cell().map_err(super::fail)?;
 e.body_hash=hex::encode(body.repr_hash().as_slice());let mut message=Message::with_ext_in_header(ExternalInboundMessageHeader{dst:e.quote.wallet.parse().map_err(super::fail)?,..Default::default()});
 message.set_body(SliceData::load_cell(body).map_err(super::fail)?);let root=message.serialize().map_err(super::fail)?;e.message_id=hex::encode(root.repr_hash().as_slice());
 if !valid_entry(&e)||proof::signed_input(&root,&e.quote.wallet,&e.body_hash,&e.signer,e.expires_at,"execute",&input(&e.quote)?).is_none(){return Err("EXCHANGE_JOURNAL".into());}
 Ok(json!({"entry":journal(&e)?,"body":STANDARD.encode(write_boc(&root).map_err(super::fail)?)}))
}
fn journal(e:&Operation)->Result<Value>{
 let mut v=serde_json::to_value(e).map_err(super::fail)?;v["wallet"]=json!(e.quote.wallet);
 v["execution"]=match e.outcome{Outcome::Pending=>Value::Null,Outcome::Rejected=>json!(false),_=>json!(true)};Ok(v)
}
fn browser_entry(v:&Value)->Result<Operation>{
 let mut native=v.clone();let o=native.as_object_mut().ok_or("EXCHANGE_JOURNAL")?;
 let wallet=o.remove("wallet").ok_or("EXCHANGE_JOURNAL")?;let execution=o.remove("execution").ok_or("EXCHANGE_JOURNAL")?;
 let e:Operation=serde_json::from_value(native).map_err(super::fail)?;
 if !valid_entry(&e)||journal(&e)?["wallet"]!=wallet||journal(&e)?["execution"]!=execution{return Err("EXCHANGE_JOURNAL".into());}Ok(e)
}
pub fn history(v:&Value)->Result<Value>{
 if super::field(v,"dapp")?!=crate::blockchain::DAPP_ID{return Err("HISTORY_SCOPE".into());}
 let mut e=browser_entry(&v["entry"])?;
 if e.outcome!=Outcome::Pending{return Err("EXCHANGE_JOURNAL".into());}
 let proof=crate::transfer::history_probe(v,&e.quote.wallet,&e.message_id,e.created_at,e.expires_at)?;
 if proof["state"]=="absent"{e.outcome=Outcome::Rejected;return Ok(json!({"state":"absent","entry":journal(&e)?}));}Ok(proof)
}
#[cfg(test)]
#[path="native_exchange_tests.rs"]
mod tests;
