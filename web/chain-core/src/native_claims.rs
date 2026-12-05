//! Thin execution adapter for the unchanged original payout module.
use num_traits::ToPrimitive;
use serde::{Serialize,Deserialize};
use serde_json::{json,Value};
use std::collections::{HashMap,HashSet};
use tvm_abi::{Token,TokenValue,Uint as AbiUint,token::{Tokenizer,Detokenizer}};
use tvm_block::MsgAddressInt;
include!("generated/claim-constants.rs");
include!("generated/claim-helpers.rs");
mod creation_receipt {use super::DAPP_ID;include!("generated/claim-identity.rs");}
#[rustfmt::skip]
#[path="generated/claims.rs"]
mod claims;
#[rustfmt::skip]
#[path="generated/listing.rs"]
mod listing;
include!("generated/listing-action.rs");
include!("generated/purchase.rs");
include!("generated/trade-types.rs");
include!("generated/trade-helpers.rs");
mod trade {
 include!("generated/trade.rs");
 include!("generated/trade-history-position.rs");
 include!("generated/trade-position-page.rs");
 // The original snapshot cache is replaced by a browser-owned immutable account.
 // The index, revision and selected rows still use the unchanged native checks.
 pub(super) fn browser_page(offset:u64,limit:u8,expected:Option<&str>,mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<ListingPage,String>{
  validate_listing_page(offset,limit,expected)?;
  let ids=active_ids(&mut get)?;
  page_from_index(offset,limit,expected,&ids,get)
 }
}
pub(super) fn secondary_page(v:&Value)->Result<Value,String>{
 let offset=super::field(v,"offset")?.parse::<u64>().map_err(super::fail)?;
 if offset.to_string()!=super::field(v,"offset")?{return Err("INVALID_SECONDARY_OFFSET".into());}
 let limit=v["limit"].as_u64().and_then(|n|u8::try_from(n).ok()).ok_or("INVALID_SECONDARY_LIMIT")?;
 let expected=match v.get("revision"){None|Some(Value::Null)=>None,Some(Value::String(s))=>Some(s.as_str()),_=>return Err("INVALID_SECONDARY_REVISION".into())};
 let mut missing=None;
 let result=trade::browser_page(offset,limit,expected,|name,input|snapshot_get(v,name,input,&mut missing));
 if let Some(need)=missing{return Ok(json!({"need":need}));}
 serde_json::to_value(result?).map_err(super::fail)
}

// Both production getters and artificial test getters use the same ABI decoding.
fn snapshot_get(v:&Value,name:&str,input:&[Token],missing:&mut Option<Value>)->Result<Vec<Token>,String>{
 let input=Detokenizer::detokenize_to_json_value(input).map_err(super::fail)?;
 if let Some(getters)=v.get("getters").and_then(Value::as_array){
  if let Some(found)=getters.iter().find(|g|g["name"]==name&&g["input"]==input){
   let abi=super::contract(v,"decodeAbi")?;
   return Tokenizer::tokenize_all_params(&abi.function(name).map_err(super::fail)?.outputs,&found["output"]).map_err(super::fail);
  }
  *missing=Some(json!({"name":name,"input":input}));return Err("NATIVE_GETTER_NEEDED".into());
 }
 if super::field(v,"address")?!=PM_ADDRESS{return Err("INVALID_MARKET_ACCOUNT".into());}
 let mut request=v.clone();request["name"]=json!(name);request["input"]=input;
 super::getter_tokens(&request)
}
fn exact_id(v:&Value,key:&str,max:u64)->Result<u64,String>{
 let raw=super::field(v,key)?;let id=raw.parse::<u64>().map_err(super::fail)?;
 if id==0||id>max||id.to_string()!=raw{return Err("INVALID_SECONDARY_ID".into());}Ok(id)
}
pub(super) fn secondary_quote(v:&Value)->Result<Value,String>{
 let wallet=super::field(v,"wallet")?;
 // Reject noncanonical wallet identities before asking the contract for data.
 let canonical=crate::blockchain::to_legacy_address(wallet);
 if !creation_receipt::same_address(wallet,&canonical)||canonical==format!("0:{}","0".repeat(64)){return Err("INVALID_WALLET".into());}
 let bet_id=exact_id(v,"betId",u64::MAX)?;
 let now=v["now"].as_u64().filter(|n|*n<=u32::MAX as u64).ok_or("INVALID_SECONDARY_TIME")?;
 let mut missing=None;
 let result=(||{
  let action=super::field(v,"action")?;
  if action=="purchase"{
   let input=[Token::new("betId",TokenValue::Uint(AbiUint::new(bet_id as u128,64)))];
   let l=snapshot_get(v,"getListing",&input,&mut missing)?;
   let p=snapshot_get(v,"getPosition",&input,&mut missing)?;
   let event_id=tok_u64(&l,"eventId")?;
   if event_id>9_007_199_254_740_991{return Err("INVALID_EVENT".into());}
   let event_input=[event_id_token(event_id)];
   let meta=snapshot_get(v,"getEventMeta",&event_input,&mut missing)?;
   let config=claims::map_fields(&snapshot_get(v,"eventConfigs",&[],&mut missing)?,"eventConfigs",event_id)?;
   let revenue=snapshot_get(v,"revenueAddress",&[],&mut missing)?;
   let token=tok_u32(&snapshot_get(v,"getEventToken",&event_input,&mut missing)?,"value0")?;
   let q=purchase_quote_from_tokens(bet_id,wallet,&l,&p,&meta,&config,&revenue,token,now)?;
   Ok(json!({"action":"purchase","eventId":q.event_id.to_string(),"betId":q.bet_id.to_string(),"tokenId":q.bet_token,
    "seller":crate::blockchain::to_legacy_address(&q.seller),"priceNano":q.price,"salePercent":q.sale_percent,"feeRecipient":q.fee_recipient}))
  }else{
   let event_id=exact_id(v,"eventId",9_007_199_254_740_991)?;
   let action:ListingAction=serde_json::from_value(json!(action)).map_err(super::fail)?;
   let q=listing::from_snapshot(event_id,bet_id,action,wallet,now,|name,input|snapshot_get(v,name,input,&mut missing))?;
   Ok(json!({"action":q.action,"eventId":q.event_id.to_string(),"betId":q.bet_id.to_string(),"tokenId":q.bet_token,
    "currentPriceNano":q.current_price,"feeNano":q.fee,"feeRecipient":q.fee_recipient,"salePercent":q.sale_percent}))
  }
 })();
 if let Some(need)=missing{return Ok(json!({"need":need}));}result
}
pub(super) fn quote(v:&Value)->Result<Value,String>{
 let id=super::field(v,"eventId")?.parse::<u64>().map_err(super::fail)?;
 if id.to_string()!=super::field(v,"eventId")?||id>9_007_199_254_740_991{return Err("INVALID_EVENT".into());}
 let wallet=super::field(v,"wallet")?;
 let mut missing=None;
 let result=claims::quote_from_snapshot(id,wallet,|name,input|{
   snapshot_get(v,name,input,&mut missing)
 });
 if let Some(need)=missing{return Ok(json!({"need":need}));}
 let quote=result?;
 // Serialize u64 IDs as strings, avoiding JavaScript Number rounding.
 Ok(json!({"eventId":quote.event_id.to_string(),"tokenId":quote.bet_token,"totalAmountNano":quote.total_amount,
 "positions":quote.positions.iter().map(|p|json!({"betId":p.bet_id.to_string(),"amountNano":p.amount})).collect::<Vec<_>>()}))
}

pub(super) fn history_position(v:&Value,bet_id:u64)->Result<Value,String>{
 let mut missing=None;let result=trade::history_position(bet_id,|name,input|snapshot_get(v,name,input,&mut missing));
 if let Some(need)=missing{return Ok(json!({"need":need}));}serde_json::to_value(result?).map_err(super::fail)
}


// app market read modules: only the browser IO boundary is new.
use tvm_block::{Account,Serializable};
include!("generated/market-ui-types.rs");
#[path="generated/market_index_cache.rs"] mod index_cache;
#[path="generated/market_personal_history.rs"] mod personal_history;
#[path="generated/market_ownership.rs"] mod ownership;
#[path="generated/market_creation_cost.rs"] mod creation_cost;
#[path="generated/market_participation.rs"] mod participation;
#[path="generated/market_publication.rs"] mod publication;
#[path="generated/market_settlement.rs"] mod ui_settlement;
mod catalog {
 include!("generated/market-catalog-browser.rs");
 pub(super) fn browser_personal(wallet:&str,before:Option<u64>,limit:u8,mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<PersonalPage,String>{
  validate_page(before,limit)?;let wallet=canonical_wallet(wallet)?;let index=prepare_personal_index(&wallet,&mut get)?;personal_page_from_index(&index,before,limit,get)
 }
}
pub(super) fn market_read(v:&Value)->Result<Value,String>{
 let mut missing=None;
 let mut get=|name:&str,input:&[Token]|snapshot_get(v,name,input,&mut missing);
 let id=v["eventId"].as_u64().unwrap_or(0);let now=v["now"].as_u64().ok_or("INVALID_TIME")?;
 let wallet=v["wallet"].as_str().unwrap_or("");
 let before=match &v["before"]{Value::Null=>None,Value::Number(n)=>Some(n.as_u64().ok_or("INVALID_CURSOR")?),_=>return Err("INVALID_CURSOR".into())};
 let limit=u8::try_from(v["limit"].as_u64().unwrap_or(20)).map_err(super::fail)?;
 let result:Result<Value,String>=(||Ok(match super::field(v,"view")?{
  "events"=>serde_json::to_value(catalog::public_page(before,limit,&mut get)?).map_err(super::fail)?,
  "event"=>serde_json::to_value(catalog::read_event(id,&mut get)?).map_err(super::fail)?,
  "personal"=>serde_json::to_value(catalog::browser_personal(wallet,before,limit,&mut get)?).map_err(super::fail)?,
  "invitations"=>serde_json::to_value(catalog::invitation_page(wallet,v["offset"].as_u64().unwrap_or(0),limit,&mut get)?).map_err(super::fail)?,
  "positions"=>serde_json::to_value(trade::positions_page(wallet,v["sold"].as_bool().ok_or("INVALID_POSITION_SCOPE")?,before,v["total"].as_u64(),limit,&mut get)?).map_err(super::fail)?,
  "creation"=>serde_json::to_value(creation_cost::from_snapshot(wallet,u32::try_from(v["token"].as_u64().ok_or("INVALID_TOKEN")?).map_err(super::fail)?,v["private"].as_bool().ok_or("INVALID_PRIVATE")?,v["wantsFee"].as_bool().ok_or("INVALID_FEE")?,now,&mut get)?).map_err(super::fail)?,
  "acceptance"=>serde_json::to_value(participation::invitation_from_snapshot(id,wallet,now,&mut get)?).map_err(super::fail)?,
  "dispute"=>serde_json::to_value(participation::dispute_from_snapshot(id,wallet,v["private"].as_bool().unwrap_or(false),now,&mut get)?).map_err(super::fail)?,
  "publication"=>serde_json::to_value(publication::from_snapshot(id,wallet,now,&mut get)?).map_err(super::fail)?,
  "settlement"=>serde_json::to_value(ui_settlement::from_snapshot(id,&mut get)?).map_err(super::fail)?,
  "stake"=>{let(amount,token)=ownership::stake_from_snapshot(id,wallet,u8::try_from(v["outcome"].as_u64().ok_or("INVALID_OUTCOME")?).map_err(super::fail)?,&mut get)?;json!(fmt_nano_token(amount,token))},
  _=>return Err("UNSUPPORTED_MARKET_VIEW".into())
 }))();
 if let Some(need)=missing{return Ok(json!({"need":need}));}result
}
