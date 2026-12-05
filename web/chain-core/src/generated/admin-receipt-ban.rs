use super::*;
use crate::native_admin::actions::admin_ban::{self as ban,BanOperation,BanOutcome};
use tvm_block::{Deserializable,Message};
fn message(value:&Value)->Option<Message> {
    let cell=read_single_root_boc(&blockchain::b64_decode(value["boc"].as_str()?).ok()?).ok()?;
    if hex::encode(cell.repr_hash().as_slice())!=hash(value["id"].as_str()?)? {return None;}
    Message::construct_from_cell(cell).ok()
}
fn selected(root:&Value,entry:&BanOperation)->Option<()> {
    let message=message(root)?;
    if !message.is_inbound_external() || message.dst_ref()?.to_string()!=PM_ADDRESS {return None;}
    let body=SliceData::load_cell(message.body()?.into_cell()).ok()?;
    if hex::encode(body.cell().repr_hash().as_slice())!=entry.body_hash {return None;}
    let abi=Contract::load(PM_ABI_JSON.as_bytes()).ok()?;
    let call=abi.decode_input(body.clone(),false,false).ok()?;
    if call.function_name!=if entry.intent.clear {"clearMarketBan"}else{"setMarketBan"} {return None;}
    if crate::native_admin::actions::tok_address(&call.tokens,"user").ok()?!=entry.intent.user {return None;}
    if !entry.intent.clear {
        if crate::native_admin::actions::tok_u32(&call.tokens,"tempBanDays").ok()?!=entry.intent.days
            ||crate::native_admin::actions::tok_bool(&call.tokens,"permanentBan").ok()?!=entry.intent.permanent
            ||ban::digest(&crate::native_admin::actions::tok_string(&call.tokens,"reason").ok()?)!=entry.intent.reason_hash {return None;}
    }
    let (headers,_,_)=tvm_abi::Function::decode_header(abi.version(),body.clone(),abi.header(),false).ok()?;
    let pubkey=headers.iter().find_map(|t| match &t.value {tvm_abi::TokenValue::PublicKey(Some(k)) if t.name=="pubkey"=>Some(*k),_=>None})?;
    if hex::encode(pubkey)!=entry.signer || headers.iter().find_map(|t| if t.name=="expire" {if let tvm_abi::TokenValue::Expire(value)=&t.value {Some(*value)}else{None}}else{None})?!=entry.expires_at {return None;}
    let (signature,data)=tvm_abi::Function::get_signature_data(abi.version(),body,Some(PM_ADDRESS.parse().ok()?)).ok()?;
    ed25519_dalek::VerifyingKey::from_bytes(&pubkey).ok()?.verify_strict(&data,&ed25519_dalek::Signature::from_slice(&signature).ok()?).ok()?;
    Some(())
}
pub(super) async fn receipt_with<F,Fut>(entry:&BanOperation,mut fetch:F)->Result<Option<BanOutcome>,String>
where F:FnMut(Vec<String>)->Fut,Fut:std::future::Future<Output=Result<Vec<Value>,String>> {
    if !ban::valid_entry(entry) {return Ok(None);}
    let roots=fetch(vec![entry.message_id.clone()]).await?;
    if roots.len()!=1 || roots[0]["id"].as_str()!=Some(&entry.message_id) || roots[0]["msg_type"].as_u64()!=Some(1)
        || !same_address(roots[0]["dst"].as_str().unwrap_or(""),PM_ADDRESS) || selected(&roots[0],entry).is_none() {return Ok(None);}
    match executed(&roots[0],PM_ADDRESS) {Some(false)=>return Ok(Some(BanOutcome::Rejected)),Some(true)=>{},None=>return Ok(None)}
    let Some(ids)=outgoing(&roots[0]) else{return Ok(None);};
    let events=if ids.is_empty(){vec![]}else{fetch(ids.clone()).await?};
    if events.len()!=ids.len() || events.iter().zip(&ids).any(|(m,id)|m["id"].as_str()!=Some(id)) {return Ok(None);}
    let mut result=None;
    for event in events {
        let Some(msg)=message(&event) else{return Ok(None);};
        if msg.src_ref().map(ToString::to_string).as_deref()!=Some(PM_ADDRESS) || !same_address(event["src"].as_str().unwrap_or(""),PM_ADDRESS) {return Ok(None);}
        // PM5 may also issue its resource requests. Only its one ban signal confirms this action.
        if event["msg_type"].as_u64()==Some(0) && msg.is_internal() {continue;}
        let Some(tokens)=event_tokens(&event,"MarketBanChanged") else{return Ok(None);};
        let (Ok(user),Ok(until),Ok(permanent),Ok(reason))=(crate::native_admin::actions::tok_address(&tokens,"user"),crate::native_admin::actions::tok_u32(&tokens,"tempBanUntil"),crate::native_admin::actions::tok_bool(&tokens,"permanentBan"),crate::native_admin::actions::tok_string(&tokens,"reason")) else{return Ok(None);};
        // Event body must also be the body of this hashed outgoing message.
        let Some(body)=msg.body() else{return Ok(None);};
        let Some(metadata)=event["body"].as_str().and_then(|v|blockchain::b64_decode(v).ok()).and_then(|v|read_single_root_boc(&v).ok()) else{return Ok(None);};
        if body.into_cell().repr_hash()!=metadata.repr_hash() || result.is_some() || user!=entry.intent.user || permanent!=entry.intent.permanent || ban::digest(&reason)!=entry.intent.reason_hash {return Ok(None);}
        let outcome=BanOutcome::BanApplied{temp_ban_until:until,permanent};
        let mut updated=entry.clone();updated.outcome=outcome.clone();
        if !ban::valid_entry(&updated) {return Ok(None);}
        result=Some(outcome);
    }
    Ok(result)
}
