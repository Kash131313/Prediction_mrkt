//! Verifies the signed input, raw finalized transaction, its exact output cells,
//! and the credit phase of every recipient. Never submits or resends a message.
use super::*;
use wallet_transfer::{TransferOperation,DeliveryStatus,RecipientProgress};
use tvm_block::{Transaction,TransactionDescr,TrComputePhase};

pub(crate) fn digest_id(value:&Value)->Option<&str>{
    let id=value["id"].as_str()?;let id=id.strip_prefix("message/").or_else(||id.strip_prefix("transaction/")).unwrap_or(id);
    wallet_transfer::hash(id).then_some(id)
}
pub(crate) fn cell(value:&Value)->Option<tvm_types::Cell> {
    let bytes=b64_decode(value["boc"].as_str()?).ok()?;
    let c=read_single_root_boc(&bytes).ok()?;
    (hex::encode(c.repr_hash().as_slice())==digest_id(value)?).then_some(c)
}
pub(crate) fn tx(value:&Value,message:&tvm_types::Cell,address:&str)->Option<Transaction> {
    if value["status_name"].as_str()!=Some("Finalized"){return None;}
    let tx=Transaction::construct_from_cell(cell(value)?).ok()?;
    if tx.account_id().to_hex_string()!=address.strip_prefix("0:")?
        ||tx.in_msg_cell()?.repr_hash()!=message.repr_hash(){return None;}Some(tx)
}
fn selected(root:&tvm_types::Cell,e:&TransferOperation)->Option<()> {
    let (method,input)=wallet_transfer::input(e).ok()?;
    signed_input(root,&e.wallet,&e.body_hash,&e.signer,e.expires_at,method,&input)
}
pub(crate) fn signed_input(root:&tvm_types::Cell,wallet:&str,body_hash:&str,signer:&str,expires_at:u32,method:&str,input:&[Token])->Option<()> {
    let msg=Message::construct_from_cell(root.clone()).ok()?;
    if !msg.is_inbound_external()||msg.dst_ref()?.to_string()!=wallet{return None;}
    let body=SliceData::load_cell(msg.body()?.into_cell()).ok()?;
    if hex::encode(body.cell().repr_hash().as_slice())!=body_hash{return None;}
    let abi=Contract::load(PN_ABI_JSON.as_bytes()).ok()?;
    let decoded=abi.decode_input(body.clone(),false,false).ok()?;
    if decoded.function_name!=method||decoded.tokens!=input{return None;}
    let (headers,_,_)=Function::decode_header(abi.version(),body.clone(),abi.header(),false).ok()?;
    let key=headers.iter().find_map(|t|match &t.value{TokenValue::PublicKey(Some(k)) if t.name=="pubkey"=>Some(*k),_=>None})?;
    let expire=headers.iter().find_map(|t|match t.value{TokenValue::Expire(n) if t.name=="expire"=>Some(n),_=>None})?;
    if hex::encode(key)!=signer||expire!=expires_at{return None;}
    let (signature,data)=Function::get_signature_data(abi.version(),body,Some(wallet.parse().ok()?)).ok()?;
    ed25519_dalek::VerifyingKey::from_bytes(&key).ok()?.verify_strict(&data,&ed25519_dalek::Signature::from_slice(&signature).ok()?).ok()?;Some(())
}
// Decoding complete outgoing cells includes service traffic without mistaking it
// for a payment. Every ECC-bearing message must be one of the reviewed transfers.
fn outputs(tx:&Transaction,e:&TransferOperation)->Option<Vec<RecipientProgress>> {
    let mut progress=e.recipients.iter().map(|a|RecipientProgress{address:a.clone(),message_id:None,status:DeliveryStatus::NotSent}).collect::<Vec<_>>();
    let token=match e.token.as_str(){"NACKL"=>1,"SHELL"=>2,"USDC"=>3,_=>return None};
    let amount=wallet_transfer::units(&e.amount_each_nano).ok()?;
    let mut count=0;let mut invalid=false;
    tx.out_msgs.iterate_slices(|mut value|{
        count+=1;if count>512{invalid=true;return Ok(false);}
        let c=value.checked_drain_reference()?;let m=Message::construct_from_cell(c.clone())?;
        if m.src_ref().map(ToString::to_string).as_deref()!=Some(&e.wallet){invalid=true;return Ok(false);}
        if m.is_outbound_external(){return Ok(true);}
        if !m.is_internal(){invalid=true;return Ok(false);}
        let Some(balance)=m.value() else{invalid=true;return Ok(false);};
        // Unknown currencies are also forbidden in a transfer output.
        if balance.other.is_empty(){return Ok(true);}
        let Some(dest)=m.dst_ref().map(ToString::to_string) else{invalid=true;return Ok(false);};
        let Some(index)=e.recipients.iter().position(|a|a==&dest) else{invalid=true;return Ok(false);};
        let Some(header)=m.int_header() else{invalid=true;return Ok(false);};
        let mut expected=tvm_block::CurrencyCollection::default();expected.set_other(token,amount)?;
        if balance!=&expected||header.bounced||header.bounce
            ||m.src_ref().map(ToString::to_string).as_deref()!=Some(&e.wallet)
            ||m.body().is_some_and(|b|b.remaining_bits()!=0||b.remaining_references()!=0)
            ||progress[index].message_id.is_some(){invalid=true;return Ok(false);}
        progress[index].message_id=Some(hex::encode(c.repr_hash().as_slice()));progress[index].status=DeliveryStatus::Pending;Ok(true)
    }).ok()?;
    (!invalid).then_some(progress)
}
pub(super) async fn receipt_with<F,Fut>(e:&TransferOperation,mut fetch:F)->Result<Option<TransferOperation>,String>
where F:FnMut(Vec<String>)->Fut,Fut:std::future::Future<Output=Result<Vec<Value>,String>> {
    if !wallet_transfer::valid_entry(e){return Ok(None);}
    let roots=fetch(vec![e.message_id.clone()]).await?;
    if roots.len()!=1{return Ok(None);}let Some(root)=cell(&roots[0]) else{return Ok(None);};
    if hex::encode(root.repr_hash().as_slice())!=e.message_id||selected(&root,e).is_none(){return Ok(None);}
    let Some(source)=tx(&roots[0]["dst_transaction"],&root,&e.wallet) else{return Ok(None);};
    let Ok(TransactionDescr::Ordinary(descr))=source.read_description() else{return Ok(None);};
    let executed=!descr.aborted&&matches!(&descr.compute_ph,TrComputePhase::Vm(v) if v.success)
        &&descr.action.as_ref().is_none_or(|a|a.success&&a.valid&&a.result_code==0);
    let Some(mut progress)=outputs(&source,e) else{return Ok(None);};
    let ids=progress.iter().filter_map(|p|p.message_id.clone()).collect::<Vec<_>>();
    // A missing recipient index must not discard verified sender execution.
    let replies=if ids.is_empty(){vec![]}else{
        match tokio::time::timeout(Duration::from_secs(6),fetch(ids.clone())).await {
            Ok(Ok(values))=>values,_=>vec![Value::Null;ids.len()],
        }
    };if replies.len()!=ids.len(){return Ok(None);}
    for (id,value) in ids.iter().zip(&replies) {
        if value.is_null(){continue;}
        let Some(message)=cell(value) else{continue;};if hex::encode(message.repr_hash().as_slice())!=*id{return Ok(None);}
        let p=progress.iter_mut().find(|p|p.message_id.as_ref()==Some(id)).unwrap();
        let Some(recipient)=tx(&value["dst_transaction"],&message,&p.address) else{continue;};
        let Ok(TransactionDescr::Ordinary(desc))=recipient.read_description() else{continue;};
        let Some(credit)=desc.credit_ph else{continue;};
        let amount=wallet_transfer::units(&e.amount_each_nano)?;let token=match e.token.as_str(){"NACKL"=>1,"SHELL"=>2,_=>3};
        let mut expected=tvm_block::CurrencyCollection::default();expected.set_other(token,amount).map_err(|_|"WALLET_TRANSFER_READ")?;
        if credit.credit==expected&&desc.bounce.is_none(){p.status=DeliveryStatus::Credited;}
    }
    // Indexers may temporarily omit a previously verified recipient transaction.
    // Only preserve earlier proof if this very same source output is present.
    for (p,old) in progress.iter_mut().zip(&e.progress) {
        if old.status==DeliveryStatus::Credited&&p.message_id==old.message_id {p.status=DeliveryStatus::Credited;}
    }
    let mut updated=e.clone();updated.execution=Some(executed);updated.outcome=wallet_transfer::outcome(&progress);updated.progress=progress;
    Ok(wallet_transfer::valid_entry(&updated).then_some(updated))
}
fn query(ids:&[String])->Result<String,String> {
    if ids.is_empty()||ids.len()>32||ids.iter().any(|id|!wallet_transfer::hash(id)){return Err("WALLET_TRANSFER_READ".into());}
    Ok(format!("{{ blockchain {{ {} }} }}",ids.iter().enumerate().map(|(i,id)|format!(r#"m{i}:message(hash:"{id}") {{ id boc dst_transaction {{ id boc status_name }} }}"#)).collect::<Vec<_>>().join("\n")))
}
pub(crate) async fn messages(ids:Vec<String>)->Result<Vec<Value>,String> {
    if ids.len()>100{return Err("WALLET_TRANSFER_READ".into());}
    let mut result=vec![];
    for batch in ids.chunks(32) {
        let request=query(batch)?;
        result.extend(receipt_network::read(&request,batch).await?);
    }
    Ok(result)
}
// A missing indexed message alone proves nothing. Known PN3 code keeps a
// monotonic ABI replay timestamp. A later wallet state whose timestamp is still
// older than this intent proves that no such external request committed. Its
// own last_paid places that state AFTER the signed deadline; finalized network
// time rules out accepting the expired request later. No local clock is proof.
fn expired_unexecuted_from_account(e:&TransferOperation,response:&Value,finalized:u32)->Option<TransferOperation> {
    if !wallet_transfer::valid_entry(e)||e.outcome!=wallet_transfer::TransferOutcome::Pending
        ||e.execution.is_some()||e.progress.iter().any(|p|p.message_id.is_some()) {return None;}
    let lifetime=u64::from(e.expires_at).checked_sub(e.created_at)?;
    if ![(30..=31),(u64::from(EXTERNAL_MESSAGE_TTL_SECS)..=u64::from(EXTERNAL_MESSAGE_TTL_SECS)+1)].iter().any(|r|r.contains(&lifetime))
        ||u64::from(finalized)<u64::from(e.expires_at)+30
        ||response.get("errors").is_some_and(|v|v.as_array().is_none_or(|a|!a.is_empty())) {return None;}
    let bytes=b64_decode(response.pointer("/data/blockchain/account/info/boc")?.as_str()?).ok()?;
    let account=Account::construct_from_cell(read_single_root_boc(&bytes).ok()?).ok()?;
    if account.status()!=tvm_block::AccountStatus::AccStateActive
        ||account.get_addr().map(ToString::to_string).as_deref()!=Some(&e.wallet)
        ||!supported_wallet_runtime(&account.get_code_hash()?)
        ||account.last_paid()<=e.expires_at||account.last_paid()>finalized {return None;}
    let abi=Contract::load(PN_ABI_JSON.as_bytes()).ok()?;
    let fields=abi.decode_storage_fields(SliceData::load_cell(account.get_data()?).ok()?,false).ok()?;
    let number=|name:&str|fields.iter().find_map(|t|match &t.value{TokenValue::Uint(v) if t.name==name=>Some(&v.number),_=>None});
    if format!("{:064x}",number("_pubkey")?)!=e.signer
        ||format!("{:064x}",number("_ownerPubkey")?)!=e.signer
        ||number("_timestamp")?.to_u64()?>=e.created_at.checked_mul(1000)?
        ||!fields.iter().any(|t|t.name=="_constructorFlag"&&t.value==TokenValue::Bool(true)) {return None;}
    let mut updated=e.clone();updated.execution=Some(false);
    for p in &mut updated.progress {p.status=DeliveryStatus::NotSent;}
    updated.outcome=wallet_transfer::TransferOutcome::Rejected;
    wallet_transfer::valid_entry(&updated).then_some(updated)
}
async fn expired_unexecuted(e:&TransferOperation)->Option<TransferOperation> {
    // Optimization only: the wallet state and network timestamp remain required.
    if wallet_transfer::now().ok()?<=u64::from(e.expires_at){return None;}
    let id=e.wallet.strip_prefix("0:")?;
    let account_query=format!(r#"{{blockchain{{account(account_id:"{id}",dapp_id:"{DAPP_ID}"){{info{{boc}}}}}}}}"#);
    for endpoint in [MAINNET_URL,MAINNET_FALLBACK_URL] {
        let checked=tokio::time::timeout(Duration::from_secs(6),async {
            // Keep Account reads separate: the node's BK adapter can fail when
            // accounts are aliased/combined with unrelated GraphQL fields.
            let account=graphql_query(endpoint,&account_query).await.ok()?;
            let boundary=graphql_query(endpoint,"{blockchain{finalizedTimestamp}}").await.ok()?;
            let finalized=boundary.pointer("/data/blockchain/finalizedTimestamp")?.as_u64()?.try_into().ok()?;
            expired_unexecuted_from_account(e,&account,finalized)
        }).await.ok().flatten();
        if checked.is_some(){return checked;}
    }
    None
}
pub(super) async fn check(e:&TransferOperation)->Option<TransferOperation> {
    tokio::time::timeout(Duration::from_secs(30),async {
        if let Ok(Ok(Some(receipt)))=tokio::time::timeout(Duration::from_secs(8),receipt_with(e,messages)).await {return Some(receipt);}
        // Finalized network time, including after a phone-clock correction,
        // decides expiry. The handset clock cannot postpone recovery forever.
        match operation_history::input(&e.wallet,&e.message_id,e.created_at,e.expires_at).await {
                Ok(Some(root))=>return receipt_with(e,|ids|operation_history::messages(ids,root.clone())).await.ok().flatten(),
                Ok(None) if e.execution.is_none()&&e.progress.iter().all(|p|p.message_id.is_none())=>{
                    let mut update=e.clone();update.execution=Some(false);update.outcome=wallet_transfer::TransferOutcome::Rejected;
                    for p in &mut update.progress{p.status=DeliveryStatus::NotSent;}
                    return wallet_transfer::valid_entry(&update).then_some(update);
                },
                _=>{},
        }
        expired_unexecuted(e).await
    }).await.ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tvm_block::{CurrencyCollection,InternalMessageHeader,AccountStatus,TrCreditPhase,TransactionDescrOrdinary,TrComputePhaseVm,ComputeSkipReason};
    const A:&str="0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B:&str="0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const C:&str="0:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
    #[tokio::test]
    async fn mainnet_jon_georgy_expired_request_was_never_executed() {
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/jon-georgy-transfer-not-executed.json")).unwrap();
        let entry:TransferOperation=serde_json::from_value(fixture["operation"].clone()).unwrap();
        assert!(receipt_with(&entry,|_|async{Ok(vec![Value::Null])}).await.unwrap().is_none());
        let updated=expired_unexecuted_from_account(&entry,&fixture["accountResponse"],fixture["finalizedTimestamp"].as_u64().unwrap() as u32).unwrap();
        assert_eq!(updated.outcome,wallet_transfer::TransferOutcome::Rejected);
        assert_eq!(updated.execution,Some(false));
        assert!(updated.progress.iter().all(|p|p.status==DeliveryStatus::NotSent&&p.message_id.is_none()));
        let dir=crate::atomic_file::tests::TestDir::new();let journal=crate::market::MarketJournal::default();journal.init(&dir.0).unwrap();
        journal.reserve_transfer(entry.clone()).unwrap();assert!(journal.transfer_state(&entry.wallet).unwrap().blocked);
        journal.update_transfer(updated.clone()).unwrap();assert!(!journal.transfer_state(&entry.wallet).unwrap().blocked);
        let restored=crate::market::MarketJournal::default();restored.init(&dir.0).unwrap();assert_eq!(restored.transfer_state(&entry.wallet).unwrap().entries,vec![updated]);
        assert!(!restored.transfer_state(&entry.wallet).unwrap().blocked);
    }
    #[test]
    fn expiry_or_missing_history_alone_never_releases_a_transfer() {
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/jon-georgy-transfer-not-executed.json")).unwrap();
        let entry:TransferOperation=serde_json::from_value(fixture["operation"].clone()).unwrap();
        let response=fixture["accountResponse"].clone();let finalized=fixture["finalizedTimestamp"].as_u64().unwrap() as u32;
        let raw=b64_decode(response.pointer("/data/blockchain/account/info/boc").unwrap().as_str().unwrap()).unwrap();
        let original=Account::construct_from_cell(read_single_root_boc(&raw).unwrap()).unwrap();
        let pack=|account:&Account|json!({"data":{"blockchain":{"account":{"info":{"boc":b64_encode(&write_boc(&account.serialize().unwrap()).unwrap())}}}}});
        for boundary in [0,entry.expires_at,entry.expires_at+29,original.last_paid()-1] {
            assert!(expired_unexecuted_from_account(&entry,&response,boundary).is_none());
        }
        for bad in [Value::Null,json!({}),json!({"data":{"blockchain":{"account":{"info":null}}}}),json!({"data":{"blockchain":{"account":{"info":{"boc":"bad"}}}}})] {
            assert!(expired_unexecuted_from_account(&entry,&bad,finalized).is_none());
        }
        let mut partial=response.clone();partial["errors"]=json!([{"message":"stale state"}]);
        assert!(expired_unexecuted_from_account(&entry,&partial,finalized).is_none());
        for change in 0..6 {
            let mut e=entry.clone();match change {
                0=>e.wallet=A.into(),1=>e.signer="f".repeat(64),2=>e.execution=Some(true),
                3=>{e.execution=Some(true);e.progress[0].message_id=Some("d".repeat(64));},
                4=>e.expires_at=(e.created_at+120) as u32,_=>e.created_at=u64::from(e.expires_at)+1,
            }
            assert!(expired_unexecuted_from_account(&e,&response,finalized).is_none(),"change {change}");
        }
        for last_paid in [entry.expires_at-1,entry.expires_at,finalized+1] {
            let mut account=original.clone();account.set_last_paid(last_paid);
            assert!(expired_unexecuted_from_account(&entry,&pack(&account),finalized).is_none());
        }
        let abi=Contract::load(PN_ABI_JSON.as_bytes()).unwrap();
        for timestamp in [entry.created_at*1000,entry.created_at*1000+1,u64::MAX] {
            let mut fields=abi.decode_storage_fields(SliceData::load_cell(original.get_data().unwrap()).unwrap(),false).unwrap();
            fields.iter_mut().find(|t|t.name=="_timestamp").unwrap().value=TokenValue::Uint(AbiUint::new(timestamp.into(),64));
            let mut account=original.clone();account.set_data(TokenValue::pack_values_into_chain(&fields,vec![],abi.version()).unwrap().into_cell().unwrap());
            assert!(expired_unexecuted_from_account(&entry,&pack(&account),finalized).is_none());
        }
        let mut unknown_code=original.clone();unknown_code.set_code(tvm_types::BuilderData::default().into_cell().unwrap());
        assert!(expired_unexecuted_from_account(&entry,&pack(&unknown_code),finalized).is_none());
    }
    fn packed(c:&tvm_types::Cell)->Value{json!({"id":hex::encode(c.repr_hash().as_slice()),"boc":b64_encode(&write_boc(c).unwrap())})}
    fn payment(dest:&str,amount:u128,token:u32)->Message {
        let mut value=CurrencyCollection::default();value.set_other(token,amount).unwrap();
        Message::with_int_header(InternalMessageHeader::with_addresses(A.parse().unwrap(),dest.parse().unwrap(),value))
    }
    fn transaction(m:&Message,address:&str,outs:&[Message],credit:Option<CurrencyCollection>,success:bool,skipped:bool)->Value {
        let mut t=Transaction::with_address_and_status(SliceData::from_string(&address[2..]).unwrap(),AccountStatus::AccStateActive);
        t.write_in_msg(Some(m)).unwrap();
        let mut vm=TrComputePhaseVm::default();vm.success=success;
        let d=TransactionDescrOrdinary{credit_ph:credit.map(|c|TrCreditPhase::with_params(None,c)),aborted:!success,
            compute_ph:if skipped{TrComputePhase::skipped(ComputeSkipReason::NoGas)}else{TrComputePhase::Vm(vm)},..Default::default()};
        t.write_description(&TransactionDescr::Ordinary(d)).unwrap();
        for output in outs{t.add_out_message(output).unwrap();}
        let mut v=packed(&t.serialize().unwrap());v["status_name"]=json!("Finalized");v
    }
    fn fixture(batch:bool,amount:&str,token:&str)->(TransferOperation,Vec<Value>,Vec<Message>) {
        let secret=hex::encode([1u8;32]);let signer=hex::encode(SigningKey::from_bytes(&[1u8;32]).verifying_key().as_bytes());
        let recipients=if batch{vec![B.into(),C.into()]}else{vec![B.into()]};
        let review=wallet_transfer::TransferReview{address:A.into(),recipients:recipients.clone(),token:token.into(),batch_mode:batch,amount_each_nano:amount.into(),total_nano:wallet_transfer::units(amount).unwrap().checked_mul(recipients.len() as u128).unwrap().to_string(),available_nano:u128::MAX.to_string(),vmshell_nano:"101".into(),reserve_vmshell_nano:"100".into(),expires_at:wallet_transfer::now().unwrap()+120,preview:false};
        let (e,p)=wallet_transfer::build(&review,&signer,&secret).unwrap();
        let root=Message::construct_from_cell(read_single_root_boc(&b64_decode(p.body_boc()).unwrap()).unwrap()).unwrap();
        let id=match token{"NACKL"=>1,"SHELL"=>2,_=>3};let n=wallet_transfer::units(amount).unwrap();
        let outputs=recipients.iter().map(|a|payment(a,n,id)).collect::<Vec<_>>();
        let mut values=vec![packed(&root.serialize().unwrap())];values[0]["dst_transaction"]=transaction(&root,A,&outputs,None,true,false);
        for (i,m) in outputs.iter().enumerate(){let mut v=packed(&m.serialize().unwrap());v["dst_transaction"]=transaction(m,&recipients[i],&[],m.value().cloned(),true,false);values.push(v);}
        (e,values,outputs)
    }
    async fn read(e:&TransferOperation,values:&[Value])->Option<TransferOperation>{receipt_with(e,|ids|std::future::ready(Ok(ids.iter().map(|id|values.iter().find(|v|digest_id(v)==Some(id)).cloned().unwrap_or(Value::Null)).collect()))).await.unwrap()}
    #[tokio::test]
    async fn exact_signed_single_and_batch_delivery_all_three_tokens() {
        for token in ["NACKL","SHELL","USDC"]{for batch in [false,true]{for amount in ["1","9007199254740993"]{
            let(e,values,_)=fixture(batch,amount,token);let observed=read(&e,&values).await.unwrap();assert_eq!(observed.outcome,wallet_transfer::TransferOutcome::Delivered);assert_eq!(observed.execution,Some(true));assert!(observed.progress.iter().all(|p|p.status==DeliveryStatus::Credited));
        }}}
    }
    #[tokio::test]
    async fn mainnet_georgy_jon_transfer_is_delivered() {
        let data:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/georgy-jon-transfer.json")).unwrap();
        let values=data["values"].as_array().unwrap();
        let root=cell(&values[0]).expect("exact root cell");
        let message=Message::construct_from_cell(root.clone()).unwrap();
        let body=SliceData::load_cell(message.body().unwrap().into_cell()).unwrap();
        let abi=Contract::load(PN_ABI_JSON.as_bytes()).unwrap();
        let(headers,_,_)=Function::decode_header(abi.version(),body.clone(),abi.header(),false).unwrap();
        let signer=headers.iter().find_map(|t|match &t.value{TokenValue::PublicKey(Some(k))=>Some(hex::encode(k)),_=>None}).unwrap();
        let expires_at=headers.iter().find_map(|t|match t.value{TokenValue::Expire(n)=>Some(n),_=>None}).unwrap();
        let address="0:07b4a18b45654ff40f57caec127b4672aed218418944589bcb3edd43ef015b00".to_string();
        let e=TransferOperation{message_id:digest_id(&values[0]).unwrap().into(),body_hash:hex::encode(body.cell().repr_hash().as_slice()),signer,wallet:message.dst_ref().unwrap().to_string(),recipients:vec![address.clone()],token:"NACKL".into(),amount_each_nano:"1500000000".into(),batch_mode:false,expires_at,created_at:1,execution:None,progress:vec![RecipientProgress{address,message_id:None,status:DeliveryStatus::Pending}],outcome:wallet_transfer::TransferOutcome::Pending};
        assert!(selected(&root,&e).is_some(),"signed input");
        let source=tx(&values[0]["dst_transaction"],&root,&e.wallet).expect("source transaction");
        assert!(outputs(&source,&e).is_some(),"source outputs");
        let result=read(&e,values).await.expect("receipt");
        assert_eq!(result.outcome,wallet_transfer::TransferOutcome::Delivered);
        assert_eq!(result.execution,Some(true));
    }
    #[tokio::test]
    async fn raw_credit_proves_receipt_even_when_recipient_code_has_no_gas() {
        let(e,mut v,outs)=fixture(false,"1","NACKL");v[1]["dst_transaction"]=transaction(&outs[0],B,&[],outs[0].value().cloned(),false,true);
        assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Delivered);
        v[1]["dst_transaction"]=transaction(&outs[0],B,&[],None,true,false);assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Pending);
    }
    #[tokio::test]
    async fn partial_delivery_is_retained_and_missing_indexes_never_erase_credit() {
        let(e,v,_)=fixture(true,"1","USDC");let first=read(&e,&v[..2]).await.unwrap();assert_eq!(first.outcome,wallet_transfer::TransferOutcome::Pending);assert_eq!(first.progress[0].status,DeliveryStatus::Credited);assert_eq!(first.progress[1].status,DeliveryStatus::Pending);
        let second=read(&first,&[v[0].clone(),v[2].clone()]).await.unwrap();assert_eq!(second.outcome,wallet_transfer::TransferOutcome::Delivered);
    }
    #[tokio::test]
    async fn signed_intent_and_linked_raw_transactions_cannot_be_substituted() {
        let(e,values,_)=fixture(false,"1","NACKL");
        for change in 0..8 {
            let mut v=values.clone();let mut operation=e.clone();
            match change {0=>operation.signer="e".repeat(64),1=>operation.body_hash="f".repeat(64),2=>operation.expires_at+=1,3=>operation.amount_each_nano="2".into(),4=>v[0]["boc"]=json!("bad"),5=>v[0]["dst_transaction"]["id"]=json!("f".repeat(64)),6=>v[0]["dst_transaction"]["status_name"]=json!("Proposed"),_=>{v[0]["dst_transaction"]=v[1]["dst_transaction"].clone();}}
            assert!(read(&operation,&v).await.is_none(),"case {change}");
        }
        let mut v=values.clone();v[1]["dst_transaction"]=v[0]["dst_transaction"].clone();assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Pending);
    }
    #[tokio::test]
    async fn wrong_amount_currency_or_duplicate_output_never_confirms_a_transfer() {
        let(e,mut v,_)=fixture(false,"1","NACKL");let root=Message::construct_from_cell(cell(&v[0]).unwrap()).unwrap();
        for outputs in [vec![payment(B,2,1)],vec![payment(B,1,2)],vec![payment(B,1,1),payment(B,1,1)],vec![payment(C,1,1)]]{
            v[0]["dst_transaction"]=transaction(&root,A,&outputs,None,true,false);assert!(read(&e,&v).await.is_none());
        }
    }
    #[tokio::test]
    async fn a_complete_root_without_payments_proves_not_sent_and_partial_is_explicit() {
        let(e,mut v,outs)=fixture(true,"1","NACKL");let root=Message::construct_from_cell(cell(&v[0]).unwrap()).unwrap();
        v[0]["dst_transaction"]=transaction(&root,A,&[],None,false,false);assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Rejected);
        v[0]["dst_transaction"]=transaction(&root,A,&outs[..1],None,false,false);let result=read(&e,&v).await.unwrap();assert_eq!(result.outcome,wallet_transfer::TransferOutcome::Partial);assert_eq!(result.progress[1].status,DeliveryStatus::NotSent);
    }
    #[tokio::test]
    async fn failed_read_malformed_recipient_credit_and_incomplete_data_remain_pending() {
        let(e,mut v,outs)=fixture(false,"1","USDC");assert!(receipt_with(&e,|_|async{Err("offline".into())}).await.is_err());assert!(read(&e,&[]).await.is_none());
        let mut bad=outs[0].value().unwrap().clone();bad.set_other(3,2).unwrap();v[1]["dst_transaction"]=transaction(&outs[0],B,&[],Some(bad),true,false);assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Pending);
        v[1]["dst_transaction"]["boc"]=json!("bad");assert_eq!(read(&e,&v).await.unwrap().outcome,wallet_transfer::TransferOutcome::Pending);
    }
    #[tokio::test]
    async fn unavailable_recipient_index_retains_verified_sender_execution() {
        let(e,v,_)=fixture(false,"1","NACKL");let mut calls=0;
        let result=receipt_with(&e,|_|{calls+=1;let value=if calls==1{Ok(vec![v[0].clone()])}else{Err("recipient index offline".into())};async move{value}}).await.unwrap().unwrap();
        assert_eq!(result.execution,Some(true));assert_eq!(result.outcome,wallet_transfer::TransferOutcome::Pending);
        assert_eq!(result.progress[0].status,DeliveryStatus::Pending);assert!(result.progress[0].message_id.is_some());
    }
    #[test]
    fn bounded_queries_and_sdk_identifier_prefixes() {
        assert!(query(&["a".repeat(64)]).unwrap().contains("id boc dst_transaction"));assert!(query(&[]).is_err());assert!(query(&vec!["a".repeat(64);33]).is_err());assert!(query(&["quote\"".into()]).is_err());
        for prefix in ["","message/","transaction/"]{assert_eq!(digest_id(&json!({"id":format!("{prefix}{}","a".repeat(64))})),Some("a".repeat(64).as_str()));}
    }
}
