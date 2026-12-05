//! Confirms this signed ban call and one linked MarketBanChanged signal.
use super::*;
use crate::market::admin_ban::{self as ban,BanOperation,BanOutcome};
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
    if crate::market::tok_address(&call.tokens,"user").ok()?!=entry.intent.user {return None;}
    if !entry.intent.clear {
        if crate::market::tok_u32(&call.tokens,"tempBanDays").ok()?!=entry.intent.days
            ||crate::market::tok_bool(&call.tokens,"permanentBan").ok()?!=entry.intent.permanent
            ||ban::digest(&crate::market::tok_string(&call.tokens,"reason").ok()?)!=entry.intent.reason_hash {return None;}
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
        let (Ok(user),Ok(until),Ok(permanent),Ok(reason))=(crate::market::tok_address(&tokens,"user"),crate::market::tok_u32(&tokens,"tempBanUntil"),crate::market::tok_bool(&tokens,"permanentBan"),crate::market::tok_string(&tokens,"reason")) else{return Ok(None);};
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
async fn ban_messages(ids:&[String])->Result<Vec<Value>,String> {
    let mut result=vec![];
    for batch in ids.chunks(QUERY_BATCH) {
        let query=messages_query(batch)?.replace("msg_type body value_other","msg_type body boc value_other");
        let response=blockchain::graphql_query(blockchain::MAINNET_URL,&query).await?;
        let data=response["data"]["blockchain"].as_object().ok_or("ADMIN_BAN_READ")?;
        for (i,id) in batch.iter().enumerate() {let m=data.get(&format!("m{i}")).ok_or("ADMIN_BAN_READ")?;
            if !m.is_null()&&m["id"].as_str()!=Some(id) {return Err("ADMIN_BAN_READ".into());}result.push(m.clone());}
    }
    Ok(result)
}
pub(in crate::market) async fn check(entry:&BanOperation)->Option<BanOutcome> {
    tokio::time::timeout(std::time::Duration::from_secs(15),receipt_with(entry,|ids|async move {ban_messages(&ids).await})).await.ok()?.ok()?
}
pub(in crate::market) async fn wait(entry:&BanOperation)->Result<Option<BanOutcome>,String> {
    tokio::time::timeout(std::time::Duration::from_secs(45),async {
        for attempt in 0..12 {if let Some(outcome)=check(entry).await{return Ok(Some(outcome));}
            if attempt<11 {tokio::time::sleep(std::time::Duration::from_secs(2)).await;}}
        Ok(None)
    }).await.unwrap_or(Ok(None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::{Token,TokenValue,AbiUint};
    use tvm_types::{BuilderData,IBitstring};
    use tvm_block::{Serializable,ExtOutMessageHeader};
    use serde_json::json;
    const A:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    fn packed(m:&Message)->Value {
        let cell=m.serialize().unwrap();
        json!({"id":hex::encode(cell.repr_hash().as_slice()),"src":m.src_ref().map(ToString::to_string),"dst":m.dst_ref().map(ToString::to_string),"msg_type":if m.is_internal(){0}else if m.is_inbound_external(){1}else{2},"boc":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap()),"body":m.body().map(|body|blockchain::b64_encode(&tvm_types::write_boc(&body.into_cell()).unwrap()))})
    }
    fn signal(request:&ban::BanRequest,until:u32)->Value {
        let abi=Contract::load(PM_ABI_JSON.as_bytes()).unwrap();let event=abi.event("MarketBanChanged").unwrap();
        let mut prefix=BuilderData::new();prefix.append_u32(event.get_id()).unwrap();
        let tokens=vec![crate::market::make_addr_token("user",&request.user).unwrap(),Token::new("tempBanUntil",TokenValue::Uint(AbiUint::new(until as u128,32))),Token::new("permanentBan",TokenValue::Bool(request.permanent)),Token::new("reason",TokenValue::String(request.reason.clone()))];
        let body=TokenValue::pack_values_into_chain(&tokens,vec![prefix.into()],&event.abi_version).unwrap().into_cell().unwrap();
        let mut message=Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(PM_ADDRESS.parse().unwrap(),Default::default()));
        message.set_body(SliceData::load_cell(body).unwrap());packed(&message)
    }
    fn fixture(clear:bool,permanent:bool)->(BanOperation,Value,Vec<Value>) {
        let key=ed25519_dalek::SigningKey::from_bytes(&[27;32]);let signer=hex::encode(key.verifying_key().to_bytes());
        let r=ban::BanRequest{user:A.into(),days:if clear||permanent{0}else{30},permanent,clear,reason:if clear{"".into()}else{"Reason 😀".into()}};
        let (method,input)=ban::input(&r).unwrap();
        let p=blockchain::prepare_external_message(PM_ADDRESS,PM_ABI_JSON,method,&input,&hex::encode(key.to_bytes()),&signer,DAPP_ID).unwrap();
        let msg=Message::construct_from_bytes(&blockchain::b64_decode(p.body_boc()).unwrap()).unwrap();let mut root=packed(&msg);
        let events=vec![signal(&r,if r.days==0 {0}else{1700000000+r.days*86400})];
        root["dst_transaction"]=json!({"id":"e".repeat(64),"account_addr":PM_ADDRESS,"in_msg":root["id"],"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":events.iter().map(|v|v["id"].clone()).collect::<Vec<_>>()});
        (BanOperation{message_id:p.message_id,body_hash:p.body_hash,signer,intent:ban::intent(&r),previous:ban::BanBefore{permanent:false,temp_ban_until:0,reason_hash:ban::digest("")},expires_at:p.expires_at,created_at:123,outcome:BanOutcome::Pending},root,events)
    }
    async fn evaluate(entry:&BanOperation,root:Value,events:Vec<Value>)->Option<BanOutcome> {
        receipt_with(entry,|ids|std::future::ready(Ok(if ids==vec![entry.message_id.clone()]{vec![root.clone()]}else{events.clone()}))).await.unwrap()
    }
    #[tokio::test]
    async fn signed_temporary_permanent_and_clear_calls_confirm_exact_signals() {
        for (clear,permanent) in [(false,false),(false,true),(true,false)] {
            let (entry,root,events)=fixture(clear,permanent);
            assert!(selected(&root,&entry).is_some(),"selected {clear} {permanent}");
            assert!(event_tokens(&events[0],"MarketBanChanged").is_some(),"signal {clear} {permanent}");
            assert!(ban::valid_entry(&entry),"entry");assert_eq!(executed(&root,PM_ADDRESS),Some(true),"execution");assert!(outgoing(&root).is_some(),"outputs");
            let m=message(&events[0]).expect("event boc");assert_eq!(m.src_ref().unwrap().to_string(),PM_ADDRESS,"source");
            let metadata=read_single_root_boc(&blockchain::b64_decode(events[0]["body"].as_str().unwrap()).unwrap()).unwrap();
            assert_eq!(m.body().unwrap().into_cell().repr_hash(),metadata.repr_hash(),"body hash");
            assert_eq!(evaluate(&entry,root,events).await,Some(BanOutcome::BanApplied{temp_ban_until:if entry.intent.days==0 {0}else{1700000000+entry.intent.days*86400},permanent}));
        }
    }
    #[tokio::test]
    async fn foreign_tampered_missing_duplicate_and_nonfinal_receipts_stay_unknown() {
        for variant in ["id","boc","hash","signer","expires","user","days","reason","finality","transaction","outputs","event","eventbody","duplicate","silent","type","compute"] {
            let (mut e,mut root,mut events)=fixture(false,false);
            match variant {
                "id"=>root["id"]=json!("a".repeat(64)),"boc"=>root["boc"]=json!("bad"),"hash"=>e.body_hash="a".repeat(64),"signer"=>e.signer="b".repeat(64),
                "expires"=>e.expires_at+=1,"user"=>e.intent.user="0:".to_string()+&"2".repeat(64),"days"=>e.intent.days=31,"reason"=>e.intent.reason_hash=ban::digest("different"),
                "finality"=>root["dst_transaction"]["status_name"]=json!("Proposed"),"transaction"=>root["dst_transaction"]["in_msg"]=json!("f".repeat(64)),
                "outputs"=>root["dst_transaction"]["out_msgs"]=Value::Null,"event"=>events[0]["id"]=json!("a".repeat(64)),"eventbody"=>events[0]["body"]=json!("bad"),
                "duplicate"=>{events.push(events[0].clone());root["dst_transaction"]["out_msgs"]=json!(events.iter().map(|e|e["id"].clone()).collect::<Vec<_>>());},
                "silent"=>{events.clear();root["dst_transaction"]["out_msgs"]=json!([]);},"type"=>root["msg_type"]=json!(0),"compute"=>root["dst_transaction"]["compute"]=Value::Null,_=>unreachable!(),
            }
            assert_eq!(evaluate(&e,root,events).await,None,"{variant}");
        }
    }
    #[tokio::test]
    async fn authenticated_but_wrong_ban_signals_never_confirm_this_call() {
        for variant in ["user","permanent","reason","until","clear"] {
            let (e,mut root,_)=fixture(false,false);let mut request=ban::BanRequest{user:A.into(),days:30,permanent:false,clear:false,reason:"Reason 😀".into()};
            let until=if variant=="until" {0}else{1700000000+30*86400};
            match variant {"user"=>request.user="0:".to_string()+&"2".repeat(64),"permanent"=>request.permanent=true,"reason"=>request.reason="other".into(),"clear"=>{request.clear=true;request.days=0;request.reason.clear();},_=>{}}
            let events=vec![signal(&request,until)];root["dst_transaction"]["out_msgs"]=json!([events[0]["id"]]);
            assert_eq!(evaluate(&e,root,events).await,None,"{variant}");
        }
    }
    #[tokio::test]
    async fn a_final_rejection_is_distinct_from_unknown_or_expired() {
        let (e,mut root,events)=fixture(false,false);root["dst_transaction"]["aborted"]=json!(true);
        assert_eq!(evaluate(&e,root.clone(),events.clone()).await,Some(BanOutcome::Rejected));
        root["dst_transaction"]["status_name"]=json!("Proposed");assert_eq!(evaluate(&e,root,events).await,None);
    }
}
