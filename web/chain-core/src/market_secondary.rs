#![allow(dead_code)]
//! Browser transport adapter for the unchanged original secondary receipt algorithms.
use super::*;
type Result<T,E=String>=std::result::Result<T,E>;
use num_traits::ToPrimitive;
use tvm_abi::Uint as AbiUint;
use tvm_block::MsgAddressInt;
include!("generated/claim-constants.rs");
include!("generated/claim-helpers.rs");
include!("generated/listing-action.rs");
include!("generated/secondary-types.rs");
use Outcome as MarketOutcome;
mod blockchain {
 pub fn to_legacy_address(s:&str)->String{crate::blockchain::to_legacy_address(s)}
 pub fn b64_decode(s:&str)->std::result::Result<Vec<u8>,String>{use base64::Engine; base64::engine::general_purpose::STANDARD.decode(s).map_err(|e|e.to_string())}
}
const PM_ABI_JSON:&str=include_str!("generated/secondary-abi.json");
mod payment_history {
 use super::*;
 use std::collections::HashSet;
 use super::native as creation_receipt;
 use native::same_address;
 include!("generated/secondary-traces.rs");
}
mod native {
 use super::*;
 include!("generated/secondary-receipt-kind.rs");
 include!("generated/secondary-receipt.rs");
 // Only locally reconstructed envelopes with finalized raw token credits get this flag.
 fn payment_delivered(message:&Value,account:&str)->bool{message["verifiedCredit"]==true&&same_address(message["dst"].as_str().unwrap_or(""),account)}
 pub(super) fn evaluate(events:&[Value],e:&Entry,successful:bool)->Result<String>{
  let s=e.secondary.as_ref().ok_or("INVALID_MARKET_RECORD")?;
  let result=if s.action=="purchase"{
   purchase_result(events,&e.wallet,&PurchaseRequest{event_id:e.event_id.parse().map_err(fail)?,bet_id:s.bet_id.parse().map_err(fail)?,seller:s.seller.clone(),price:s.price_nano.clone(),sale_percent:Some(s.sale_percent),fee_recipient:Some(s.fee_recipient.clone())},s.token_id)
  }else{
   listing_result(events,&e.wallet,&ListingRequest{event_id:e.event_id.parse().map_err(fail)?,bet_id:s.bet_id.parse().map_err(fail)?,action:serde_json::from_value(json!(s.action)).map_err(fail)?,price:s.price_nano.clone(),fee:s.fee_nano.clone(),fee_recipient:s.fee_recipient.clone()},s.token_id,successful)
  };
  Ok(match result{Receipt::PositionBought(_)=>"bought",Receipt::Refunded=>"refunded",Receipt::Listing(MarketOutcome::ListingChanged{..})=>"changed",Receipt::Listing(MarketOutcome::ListingRefunded{..})=>"refunded",Receipt::Listing(MarketOutcome::ListingUnchanged{..})=>"unchanged",Receipt::Rejected(_)=>"rejected",_=>"pending"}.into())
 }
}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub(super) struct Secondary{pub token_id:u32,pub action:String,pub bet_id:String,pub price_nano:String,pub fee_nano:String,pub seller:String,pub sale_percent:u8,pub fee_recipient:String}
fn amount(s:&str)->Result<u128>{let n=s.parse::<u128>().map_err(fail)?;if n.to_string()!=s{return Err("INVALID_MARKET_RECORD".into());}Ok(n)}
pub(super) fn valid(s:&Secondary,e:&Entry)->Result<()>{
 let bet=s.bet_id.parse::<u64>().map_err(fail)?;let price=amount(&s.price_nano)?;let fee=amount(&s.fee_nano)?;
 let addr=|a:&str|a.starts_with("0:")&&hash(&a[2..])&&a!=format!("0:{}","0".repeat(64));
 if ![1,2,3].contains(&s.token_id)||bet==0||bet.to_string()!=s.bet_id||!["create","edit","cancel","purchase"].contains(&s.action.as_str())||s.sale_percent>100
 ||(s.action=="cancel")!=(price==0)||s.action!="create"&&fee!=0||!addr(&s.seller)
 ||s.action=="purchase"&&(s.seller==e.wallet||!addr(&s.fee_recipient))
 ||s.action!="purchase"&&(s.seller!=e.wallet||(fee==0)!=(s.fee_recipient.is_empty())||fee>0&&!addr(&s.fee_recipient))
 ||e.outcome=="bought"&&s.action!="purchase"||e.outcome=="changed"&&s.action=="purchase"
 ||e.outcome=="refunded"&&s.action!="purchase"&&!(s.action=="create"&&fee>0)
 ||e.outcome=="unchanged"&&!(s.action=="create"&&fee==0){return Err("INVALID_MARKET_RECORD".into());}Ok(())
}
pub(super) fn payload(v:&Value,e:&Entry)->Result<tvm_types::Cell>{
 let s=e.secondary.as_ref().ok_or("INVALID_MARKET_RECORD")?;
 let mut input=vec![Token::new("eventId",TokenValue::Uint(Uint::new(e.event_id.parse::<u128>().map_err(fail)?,64))),Token::new("betId",TokenValue::Uint(Uint::new(s.bet_id.parse::<u128>().map_err(fail)?,64)))];
 let method=match s.action.as_str(){"create"=>{input.push(Token::new("price",TokenValue::Uint(Uint::new(amount(&s.price_nano)?,128))));"listBetForSale"},"edit"=>{input.push(Token::new("newPrice",TokenValue::Uint(Uint::new(amount(&s.price_nano)?,128))));"editListing"},"cancel"=>"cancelListing","purchase"=>"buyBet",_=>return Err("INVALID_MARKET_RECORD".into())};
 contract(v,"pmAbi")?.function(method).map_err(fail)?.encode_input(&Default::default(),&input,true,None,None).map_err(fail)?.into_cell().map_err(fail)
}
pub(super) fn receipt(v:&Value,mut e:Entry,target:&Transaction)->Result<Value>{
 let previous=e.clone();let s=e.secondary.as_ref().ok_or("INVALID_MARKET_RECORD")?.clone();let successful=executed(target)?;
 let out=outputs(target)?;if out.len()>512{return Err("MARKET_PROOF_INVALID".into());}let replies=v["refunds"].as_array().ok_or("MARKET_PROOF_INVALID")?;
 let mut envelopes=Vec::new();let mut required=std::collections::HashSet::new();let mut follow=Vec::new();
 for cell in out{
  let id=hex::encode(cell.repr_hash().as_slice());let m=Message::construct_from_cell(cell.clone()).map_err(fail)?;
  if m.src_ref().map(ToString::to_string).as_deref()!=Some(PM)||m.have_state_init(){return Err("MARKET_PROOF_INVALID".into());}
  let mut envelope=json!({"id":id,"src":PM,"value_other":[]});
  if m.is_internal(){
   let h=m.int_header().ok_or("MARKET_PROOF_INVALID")?;
   envelope["msg_type"]=json!(0);let dst=m.dst_ref().ok_or("MARKET_PROOF_INVALID")?.to_string();envelope["dst"]=json!(dst);
   if !h.value.other.is_empty(){
    let n=h.value.get_other(s.token_id).map_err(fail)?.ok_or("MARKET_PROOF_INVALID")?.to_string().parse::<u128>().map_err(fail)?;
    let mut expected=tvm_block::CurrencyCollection::default();expected.set_other(s.token_id,n).map_err(fail)?;
    if n==0||h.value.other!=expected.other||h.bounced&&(successful||dst!=e.wallet||n!=amount(if s.action=="purchase"{&s.price_nano}else{&s.fee_nano})?)||!required.insert(id.clone()){return Err("MARKET_PROOF_INVALID".into());}
    envelope["value_other"]=json!([{"currency":s.token_id,"value":n.to_string()}]);
    if let Some(reply)=replies.iter().find(|r|r["id"]==id){
     if checked_cell(reply)?.repr_hash()!=cell.repr_hash(){return Err("MARKET_PROOF_INVALID".into());}
     let credited=tx(&reply["dst_transaction"],&cell,&dst)?;
     let TransactionDescr::Ordinary(d)=credited.read_description().map_err(fail)? else{return Err("MARKET_PROOF_INVALID".into());};
     if d.bounce.is_none()&&d.credit_ph.as_ref().is_some_and(|c|c.credit.other==expected.other){envelope["verifiedCredit"]=json!(true);}else{follow.push(id.clone());}
    }else{follow.push(id.clone());}
   }
  }else if m.is_outbound_external(){
   envelope["msg_type"]=json!(2);envelope["body"]=json!(STANDARD.encode(write_boc(&m.body().ok_or("MARKET_PROOF_INVALID")?.into_cell()).map_err(fail)?));
  }else{return Err("MARKET_PROOF_INVALID".into());}
  envelopes.push(envelope);
 }
 let mut seen=std::collections::HashSet::new();for reply in replies.iter().filter(|r|!r.is_null()){let id=digest_id(reply)?;if !required.contains(id)||!seen.insert(id){return Err("MARKET_PROOF_INVALID".into());}}
 let state=if !successful&&required.is_empty()&&s.fee_nano=="0"&&s.action!="purchase"{"rejected".into()}else{native::evaluate(&envelopes,&e,successful)?};
 if follow.is_empty(){e.outcome=state;}
 if previous.outcome!="pending"&&previous!=e{return Err("MARKET_PROOF_CONFLICT".into());}super::valid(&e)?;
 Ok(json!({"entry":e,"follow":follow}))
}
