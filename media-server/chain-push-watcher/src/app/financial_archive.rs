//! Offline financial facts from authenticated finalized transaction BOCs.
use crate::{blockchain,exchange,market};
use serde::{Serialize,Deserialize};
use serde_json::{Value,json};
use tvm_block::{Deserializable,Transaction,TransactionDescr,TrComputePhase,Message};
use tvm_types::{read_single_root_boc,SliceData};
use tvm_abi::{Contract,token::Detokenizer};
const READ:&str="ARCHIVE_PROOF";
#[derive(Debug,Serialize,Deserialize)]
pub struct Proof {pub id:String,pub account:String,pub created:u32,pub boc:String}
#[derive(Debug,Serialize,Deserialize)]
pub struct Participant {pub wallet:String,pub role:String}
#[derive(Debug,Serialize,Deserialize)]
pub struct Fact {pub id:String,pub category:String,pub kind:String,pub created:u32,pub transaction_id:String,pub payload:Value,pub participants:Vec<Participant>,#[serde(default)] pub metadata:Option<Value>}
#[derive(Debug,Serialize,Deserialize)]
pub struct Decoded {pub proofs:Vec<Proof>,pub facts:Vec<Fact>,#[serde(default)]pub wallets:Vec<String>,#[serde(default)]pub admin_public_key:Option<String>}
fn wallet(raw:&str)->Option<String>{
 let id=blockchain::extract_account_id(raw);if id.len()!=64||id=="0".repeat(64)||!id.bytes().all(|b|b.is_ascii_hexdigit())||raw.split_once("::").is_some_and(|(d,_)|!d.eq_ignore_ascii_case(blockchain::DAPP_ID)){return None;}
 Some(format!("{}::{}",blockchain::DAPP_ID,id.to_ascii_lowercase()))
}
fn roles(v:&Value)->Vec<Participant>{
 let mut result=Vec::new();
 for (key,role) in [("owner","owner"),("claimant","recipient"),("creator","actor"),("actor","actor"),("user","actor"),("seller","seller"),("buyer","buyer"),("recipient","recipient"),("opponent","recipient")]{
  if let Some(w)=v[key].as_str().and_then(wallet){if !result.iter().any(|p:&Participant|p.wallet==w&&p.role==role){result.push(Participant{wallet:w,role:role.into()});}}
 }
 if let Some(entries)=v["payments"].as_array(){for p in entries{if let Some(w)=p["recipient"].as_str().or_else(||p["to"].as_str()).and_then(wallet){if !result.iter().any(|p|p.wallet==w&&p.role=="recipient"){result.push(Participant{wallet:w,role:"recipient".into()});}}}}
 result.sort_by(|a,b|a.wallet.cmp(&b.wallet).then(a.role.cmp(&b.role)));result
}
pub fn decode(account:&str,nodes:&[Value])->Result<Decoded,String>{
 let account=wallet(account).ok_or(READ)?;if nodes.len()>500{return Err(READ.into());}
 let legacy=format!("0:{}",blockchain::extract_account_id(&account));
 let pm=legacy==blockchain::PM_ADDRESS;let swap=legacy==exchange::exchange_vault_address();
 let abi=if pm{Some(Contract::load(blockchain::PM_ABI_JSON.as_bytes()).map_err(|_|READ)?)}else if swap{Some(Contract::load(exchange::EXCHANGE_ABI_JSON.as_bytes()).map_err(|_|READ)?)}else{None};
 let mut result=Decoded{proofs:Vec::new(),facts:Vec::new(),wallets:Vec::new(),admin_public_key:None};let mut seen=std::collections::HashSet::new();
 for node in nodes {
  if node["status_name"]!="Finalized"||node["account_addr"].as_str().and_then(wallet).as_deref()!=Some(account.as_str()){return Err(READ.into());}
  let boc=node["boc"].as_str().ok_or(READ)?;if boc.len()>24*1024*1024{return Err(READ.into());}
  let cell=read_single_root_boc(&blockchain::b64_decode(boc)?).map_err(|_|READ)?;
  let id=hex::encode(cell.repr_hash().as_slice());if node["id"].as_str().map(|s|s.strip_prefix("transaction/").unwrap_or(s))!=Some(id.as_str())||!seen.insert(id.clone()){return Err(READ.into());}
  let tx=Transaction::construct_from_cell(cell).map_err(|_|READ)?;
  if tx.account_id().to_hex_string()!=blockchain::extract_account_id(&account){return Err(READ.into());}
  result.proofs.push(Proof{id:id.clone(),account:account.clone(),created:tx.now(),boc:boc.into()});
  let TransactionDescr::Ordinary(d)=tx.read_description().map_err(|_|READ)? else{continue};
  let success=!d.aborted&&matches!(d.compute_ph,TrComputePhase::Vm(ref vm) if vm.success)&&d.action.as_ref().is_some_and(|a|a.valid&&a.success&&!a.no_funds&&a.result_code==0&&a.skipped_actions==0);
  if let Some(abi)=&abi {
   if !success{continue;}
   let actor=tx.read_in_msg().map_err(|_|READ)?.as_ref().and_then(|m|m.src_ref()).map(ToString::to_string);
   let mut outgoing=Vec::new();tx.out_msgs.iterate_slices(|mut s|{outgoing.push(s.checked_drain_reference()?);Ok(true)}).map_err(|_|READ)?;
   for cell in outgoing {
    let m=Message::construct_from_cell(cell.clone()).map_err(|_|READ)?;
    if !m.is_outbound_external(){continue;}
    if m.src_ref().map(ToString::to_string).as_deref()!=Some(legacy.as_str()){return Err(READ.into());}
    let Some(body)=m.body()else{continue};let body=SliceData::load_cell(body.into_cell()).map_err(|_|READ)?;let mut peek=body.clone();let code=peek.get_next_u32().map_err(|_|READ)?;
    let Some(e)=abi.events().values().find(|e|e.get_id()==code)else{continue};
    if !["ListingBought","BetPlaced","MarketPaymentsV1","WinningsClaimed","EventCreated","InvitationAccepted","InvitationRejected","PrivateBetPublished","PublicationRequested","EventCancelled","ResultProposed","ResultAnnounced","EventResolved","DisputeOpened","AdminResolved","PublicationDepositsResolved","ListingCreated","ListingCancelled","ExchangePerformed"].contains(&e.name.as_str()){continue;}
    let tokens=e.decode_input(body,false).map_err(|_|READ)?;let mut payload=Detokenizer::detokenize_to_json_value(&tokens).map_err(|_|READ)?;
    if let Some(actor)=actor.as_deref(){payload["actor"]=json!(actor);}
    if let Some(input)=tx.read_in_msg().map_err(|_|READ)?{
        if let Some(value)=input.value(){let amounts=blockchain::ecc_balances_nano(value)?;let tokens:Vec<u32>=amounts.iter().filter(|(k,v)|(1..=3).contains(*k)&&**v>0).map(|(k,_)|*k).collect();if tokens.len()==1{payload["bet_token"]=json!(tokens[0]);}}
    }
    let participants=roles(&payload);
    payload["message_id"]=json!(hex::encode(cell.repr_hash().as_slice()));
    result.facts.push(Fact{id:hex::encode(cell.repr_hash().as_slice()),category:if e.name=="ListingBought"{"secondary"}else if swap{"exchange"}else{"market"}.into(),kind:e.name.clone(),created:tx.now(),transaction_id:id.clone(),metadata:Some(event_trace(&tx,&payload,&e.name)?),payload,participants});
   }
  }else{
   if let Some(credit)=blockchain::wallet_history::verified_incoming_transaction(&legacy,node)?{
    let amounts=json!({"1":credit.nackl_nano,"2":credit.shell_nano,"3":credit.usdc_nano});
    if ["1","2","3"].iter().any(|k|amounts[k].as_str().is_some_and(|s|s.parse::<u128>().is_ok_and(|n|n>0))){
     result.facts.push(Fact{id:format!("{}:credit",credit.id),category:"transfer".into(),kind:"IncomingCredit".into(),created:tx.now(),transaction_id:id.clone(),payload:json!({"message_id":credit.id,"amounts":amounts,"counterparty":credit.counterparty,"direction":"incoming","delivery":"credited"}),participants:vec![Participant{wallet:account.clone(),role:"recipient".into()}],metadata:Some(trace(&tx)?)});
    }
   }
   if success{
    let mut outgoing=Vec::new();tx.out_msgs.iterate_slices(|mut s|{outgoing.push(s.checked_drain_reference()?);Ok(true)}).map_err(|_|READ)?;
    for cell in outgoing{
     let m=Message::construct_from_cell(cell.clone()).map_err(|_|READ)?;if !m.is_internal(){continue;}
     if m.src_ref().map(ToString::to_string).as_deref()!=Some(legacy.as_str()){return Err(READ.into());}
     let amounts=blockchain::ecc_balances_nano(m.value().ok_or(READ)?)?;let amounts:std::collections::BTreeMap<String,String>=amounts.into_iter().filter(|(k,v)|(1..=3).contains(k)&&*v>0).map(|(k,v)|(k.to_string(),v.to_string())).collect();if amounts.is_empty(){continue;}
     let message=hex::encode(cell.repr_hash().as_slice());
     result.facts.push(Fact{id:format!("{message}:sent"),category:"transfer".into(),kind:"OutgoingPayment".into(),created:tx.now(),transaction_id:id.clone(),payload:json!({"message_id":message,"amounts":amounts,"counterparty":m.dst_ref().map(ToString::to_string).unwrap_or_default(),"direction":"outgoing","delivery":"sent"}),participants:vec![Participant{wallet:account.clone(),role:"sender".into()}],metadata:Some(trace(&tx)?)});
    }
   }
  }
 }
 Ok(result)
}

pub fn enrich(decoded:&mut Decoded,boc:&str)->Result<(),String>{
 let account=tvm_block::Account::construct_from_cell(read_single_root_boc(&blockchain::b64_decode(boc)?).map_err(|_|READ)?).map_err(|_|READ)?;
 if account.get_addr().map(ToString::to_string).as_deref()!=Some(blockchain::PM_ADDRESS){return Err(READ.into());}
 decoded.admin_public_key=Some(market::archive_admin_key(&account)?);
 decoded.wallets=market::archive_wallets(&account)?.into_iter().map(|raw|wallet(&raw).ok_or_else(||READ.to_string())).collect::<Result<Vec<_>,_>>()?;
 for f in &mut decoded.facts{if f.kind=="ListingBought"{
  let id=market::notification_facts::number(&f.payload,"betId")?;
  if let Ok(p)=market::archive_position(&account,id){if market::notification_facts::number(&f.payload,"eventId")?!=p.event_id{return Err(READ.into());}let mut metadata=f.metadata.take().unwrap_or_else(||json!({}));metadata.as_object_mut().ok_or(READ)?.extend(json!({"event_title":p.event_title,"outcome_label":p.outcome_label,"amount_nano":p.amount_nano,"bet_token":p.bet_token}).as_object().ok_or(READ)?.clone());f.metadata=Some(metadata);}
 }}Ok(())
}

// Public account history is separate from wallet-owned financial participants.
// Keep the requested DApp intact, including for the admin's custom addresses.
pub fn decode_public(account:&str,nodes:&[Value])->Result<Decoded,String>{
 let validated=blockchain::wallet_transfer::recipient_address(account)?;
 let account=if account.contains("::"){account.trim().to_ascii_lowercase()}else{blockchain::to_sdk3_address(&validated)};
 if nodes.len()>500{return Err(READ.into());}
 let mut decoded=Decoded{proofs:vec![],facts:vec![],wallets:vec![],admin_public_key:None};let mut seen=std::collections::HashSet::new();
 for node in nodes{
  let raw=node["account_addr"].as_str().ok_or(READ)?;
  if node["status_name"]!="Finalized"||blockchain::extract_account_id(raw)!=blockchain::extract_account_id(&account)||raw.contains("::")&&raw!=account{return Err(READ.into());}
  let boc=node["boc"].as_str().ok_or(READ)?;if boc.len()>24*1024*1024{return Err(READ.into());}
  let cell=read_single_root_boc(&blockchain::b64_decode(boc)?).map_err(|_|READ)?;let id=hex::encode(cell.repr_hash().as_slice());
  if node["id"].as_str().map(|s|s.strip_prefix("transaction/").unwrap_or(s))!=Some(id.as_str())||!seen.insert(id.clone()){return Err(READ.into());}
  let tx=Transaction::construct_from_cell(cell).map_err(|_|READ)?;if tx.account_id().to_hex_string()!=blockchain::extract_account_id(&account){return Err(READ.into());}
  decoded.proofs.push(Proof{id,account:account.clone(),created:tx.now(),boc:boc.into()});
 }Ok(decoded)
}
fn trace(tx:&Transaction)->Result<Value,String>{
 let mut ids=Vec::new();tx.out_msgs.iterate_slices(|mut s|{ids.push(hex::encode(s.checked_drain_reference()?.repr_hash().as_slice()));Ok(true)}).map_err(|_|READ)?;
 Ok(json!({"input_message_id":tx.in_msg_cell().map(|c|hex::encode(c.repr_hash().as_slice())),"output_message_ids":ids}))
}

fn event_trace(tx:&Transaction,payload:&Value,kind:&str)->Result<Value,String>{let mut metadata=trace(tx)?;let key=if kind=="EventCreated"{"id"}else{"eventId"};if let Ok(id)=market::notification_facts::number(payload,key){if id>0{metadata["event_id"]=json!(id);}}Ok(metadata)}

#[cfg(test)]
mod archive_public_tests{
 use super::*;use tvm_block::{Serializable,AccountStatus};
 #[test]
 fn public_history_keeps_foreign_dapp_and_checks_the_original_transaction(){
  let id="b".repeat(64);let foreign=format!("{}::{id}","c".repeat(64));
  let mut tx=Transaction::with_address_and_status(SliceData::from_string(&id).unwrap(),AccountStatus::AccStateActive);tx.set_now(123);tx.write_description(&TransactionDescr::Ordinary(Default::default())).unwrap();let cell=tx.serialize().unwrap();
  let node=json!({"id":hex::encode(cell.repr_hash().as_slice()),"boc":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap()),"account_addr":foreign,"status_name":"Finalized"});
  let decoded=decode_public(&foreign,&[node.clone()]).unwrap();assert_eq!(decoded.proofs[0].account,foreign);assert!(decoded.facts.is_empty());assert!(decode(&foreign,&[node.clone()]).is_err());
  assert!(decode_public(&format!("{}::{id}","d".repeat(64)),&[node.clone()]).is_err());
  let mut bad=node;bad["id"]=json!("e".repeat(64));assert!(decode_public(&foreign,&[bad]).is_err());
 }
}
