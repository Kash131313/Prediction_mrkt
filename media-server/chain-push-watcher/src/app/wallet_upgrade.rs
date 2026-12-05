//! Durable PN3 code updates. Reconciliation never submits another message.
use super::*;
use tvm_block::{TransactionDescr, TrComputePhase};
use wallet_transfer_receipt::{cell, tx, signed_input};

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all="snake_case")]
pub enum Outcome { Pending, Updated, Rejected }
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub wallet:String, pub signer:String, pub message_id:String, pub body_hash:String,
    pub previous_code_hash:String, pub target_code_hash:String, pub target_code:String,
    pub expires_at:u32, pub created_at:u64, pub outcome:Outcome,
}
#[derive(serde::Serialize)]
pub struct State { pub entries:Vec<Operation>, pub blocked:bool, pub other_pending:bool }
fn code(e:&Operation)->Option<tvm_types::Cell> {
    if e.target_code.len()>1_000_000{return None;}
    let c=read_single_root_boc(&b64_decode(&e.target_code).ok()?).ok()?;
    (hex::encode(c.repr_hash().as_slice())==e.target_code_hash).then_some(c)
}
pub fn valid(e:&Operation)->bool {
    wallet_transfer::wallet_address(&e.wallet).is_ok_and(|a|a==e.wallet)
        && [&e.signer,&e.message_id,&e.body_hash,&e.previous_code_hash,&e.target_code_hash].iter().all(|s|wallet_transfer::hash(s)&&s.to_ascii_lowercase()==**s)
        && e.previous_code_hash!=e.target_code_hash && e.expires_at>0 && e.created_at>0
        && e.created_at<=u64::from(e.expires_at) && code(e).is_some()
}
pub fn build(wallet:&str, signer:&str, secret:&str, previous:&str)->Result<(Operation,PreparedExternalMessage),String> {
    let wallet=wallet_transfer::wallet_address(wallet)?;
    let newcode=pn_upgrade_code_cell()?;
    let target=hex::encode(newcode.repr_hash().as_slice());
    if target==previous {return Err("WALLET_UPDATE_CURRENT".into());}
    let signer=signer.to_ascii_lowercase();
    let bytes=zeroize::Zeroizing::new(hex::decode(secret).map_err(|_|"WALLET_UPDATE_KEY")?);
    let sk:zeroize::Zeroizing<[u8;32]>=zeroize::Zeroizing::new(bytes.as_slice().try_into().map_err(|_|"WALLET_UPDATE_KEY")?);
    if hex::encode(SigningKey::from_bytes(&sk).verifying_key().as_bytes())!=signer{return Err("WALLET_UPDATE_KEY".into());}
    let prepared=prepare_external_message(&wallet,PN_ABI_JSON,"upgradeCode",&[Token::new("newcode",TokenValue::Cell(newcode.clone()))],secret,&signer,DAPP_ID)?;
    let e=Operation{wallet,signer,message_id:prepared.message_id.clone(),body_hash:prepared.body_hash.clone(),
        previous_code_hash:previous.to_ascii_lowercase(),target_code_hash:target,target_code:b64_encode(&write_boc(&newcode).map_err(|_|"WALLET_UPDATE_CODE")?),
        expires_at:prepared.expires_at,created_at:wallet_transfer::now()?,outcome:Outcome::Pending};
    if !valid(&e){return Err("WALLET_UPDATE_JOURNAL".into());}Ok((e,prepared))
}
pub async fn record<F:std::future::Future<Output=Result<String,String>>>(journal:&crate::market::MarketJournal,e:Operation,send:F)->Result<Operation,String> {
    journal.reserve_upgrade(e.clone())?;
    // Poll sending only after a durable reservation. Timeout/revocation keeps it.
    let _ = send.await;
    Ok(e)
}
pub(crate) fn receipt(e:&Operation,value:&Value,current_code:&str)->Option<Outcome> {
    if !valid(e){return None;}
    let root=cell(value)?;
    if hex::encode(root.repr_hash().as_slice())!=e.message_id{return None;}
    signed_input(&root,&e.wallet,&e.body_hash,&e.signer,e.expires_at,"upgradeCode",&[Token::new("newcode",TokenValue::Cell(code(e)?))])?;
    let transaction=tx(&value["dst_transaction"],&root,&e.wallet)?;
    let TransactionDescr::Ordinary(d)=transaction.read_description().ok()? else{return None;};
    let executed=!d.aborted && matches!(d.compute_ph,TrComputePhase::Vm(ref v) if v.success)
        && d.action.as_ref().is_none_or(|a|a.valid&&a.success&&a.result_code==0);
    if executed && current_code==e.target_code_hash {Some(Outcome::Updated)}
    else if !executed && current_code==e.previous_code_hash {Some(Outcome::Rejected)}
    else {None}
}
pub async fn recheck(journal:&crate::market::MarketJournal,wallet:&str)->Result<State,String> {
    let state=journal.upgrade_state(wallet)?;
    for e in state.entries.iter().filter(|e|e.outcome==Outcome::Pending) {
        let checked=tokio::time::timeout(Duration::from_secs(20),async {
            let values=wallet_transfer_receipt::messages(vec![e.message_id.clone()]).await.ok()?;
            let current=crate::market::get_pn_onchain_code_hash(&e.wallet).await.ok()?;
            receipt(e,values.first()?,&current)
        }).await.ok().flatten();
        if let Some(outcome)=checked {let mut next=e.clone();next.outcome=outcome;journal.finish_upgrade(next)?;}
    }
    journal.upgrade_state(wallet)
}

#[cfg(test)]
mod tests {
    #[test]
    fn mainnet_georgy_upgrade_matches_the_exact_signed_finalized_transaction() {
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/georgy-wallet-upgrade.json")).unwrap();
        let operation:Operation=serde_json::from_value(fixture["operation"].clone()).unwrap();
        assert_eq!(operation.wallet,"0:0124de720c3e299f54698e2fbdc0d80465ab7958272dd36f3846e81499753b1c");
        assert_eq!(operation.previous_code_hash,pn_bundled_code_hash().unwrap());
        assert_eq!(operation.target_code_hash,pn_upgrade_code_hash().unwrap());
        assert_eq!(receipt(&operation,&fixture["message"],&operation.target_code_hash),Some(Outcome::Updated));
        assert_eq!(receipt(&operation,&fixture["message"],&operation.previous_code_hash),None);
        let mut foreign=operation.clone();foreign.wallet="0:07b4a18b45654ff40f57caec127b4672aed218418944589bcb3edd43ef015b00".into();
        assert_eq!(receipt(&foreign,&fixture["message"],&operation.target_code_hash),None);
    }

    #[test]
    fn upgraded_runtime_keeps_the_original_factory_identity() {
        assert_eq!(pn_bundled_code_hash().unwrap(), "b49680e7d4e08c7128ae8150440a01cfbd77afb1738905f662551cf93897a56b");
        assert_ne!(pn_upgrade_code_hash().unwrap(), pn_bundled_code_hash().unwrap());
        assert!(supported_wallet_runtime(&pn_upgrade_code_cell().unwrap().repr_hash()));
        assert!(supported_wallet_runtime(&pn_bundled_code_cell().unwrap().repr_hash()));
        assert!(!supported_wallet_runtime(&tvm_types::UInt256::default()));
    }

    #[test]
    fn creation_uses_current_code_and_both_original_identities_remain_verifiable() {
        let public=hex::encode(SigningKey::from_bytes(&[1u8;32]).verifying_key().as_bytes());
        let name="TemplateFixture";
        let legacy=pn_bundled_code_hash().unwrap();let current=pn_creation_code_hash().unwrap();
        let old=compute_note_address_with_code(&public,name,&legacy).unwrap();
        let new=compute_note_address_with_name(&public,name).unwrap();
        assert_ne!(old.0,new.0);
        assert_eq!(compute_note_address_with_code(&public,name,&current).unwrap(),new);
        assert_eq!(pn_identity_code_hash(&public,name,&old.0).unwrap(),legacy);
        assert_eq!(pn_identity_code_hash(&public,name,&new.0).unwrap(),current);
        for address in [&old.0,&new.0] {
            assert!(pn_identity_code_hash(&public,"WrongName",address).is_err());
            assert!(pn_identity_code_hash(&hex::encode(SigningKey::from_bytes(&[2u8;32]).verifying_key().as_bytes()),name,address).is_err());
        }
        assert!(compute_note_address_with_code(&public,name,&"a".repeat(64)).is_err());
    }

    use super::*;
    use std::fs;
    use crate::atomic_file::tests::TestDir;
    use tvm_block::{Transaction,AccountStatus,TransactionDescrOrdinary,TrComputePhaseVm};
    const A:&str="0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    fn fixture()->(Operation,PreparedExternalMessage) {
        let key=[1u8;32];let signer=hex::encode(SigningKey::from_bytes(&key).verifying_key().as_bytes());
        build(A,&signer,&hex::encode(key),&"b".repeat(64)).unwrap()
    }
    fn proof(e:&Operation,p:&PreparedExternalMessage,success:bool)->Value {
        let root=read_single_root_boc(&b64_decode(&p.body).unwrap()).unwrap();
        let m=Message::construct_from_cell(root.clone()).unwrap();
        let mut t=Transaction::with_address_and_status(SliceData::from_string(&A[2..]).unwrap(),AccountStatus::AccStateActive);
        t.write_in_msg(Some(&m)).unwrap();let mut vm=TrComputePhaseVm::default();vm.success=success;
        t.write_description(&TransactionDescr::Ordinary(TransactionDescrOrdinary{aborted:!success,compute_ph:TrComputePhase::Vm(vm),..Default::default()})).unwrap();
        let tc=t.serialize().unwrap();serde_json::json!({"id":e.message_id,"boc":b64_encode(&write_boc(&root).unwrap()),"dst_transaction":{"id":hex::encode(tc.repr_hash().as_slice()),"boc":b64_encode(&write_boc(&tc).unwrap()),"status_name":"Finalized"}})
    }
    #[test] fn exact_transaction_and_live_code_both_required() {
        let (e,p)=fixture();let v=proof(&e,&p,true);
        assert_eq!(receipt(&e,&v,&e.target_code_hash),Some(Outcome::Updated));
        assert_eq!(receipt(&e,&v,&e.previous_code_hash),None);
        let mut wrong=v.clone();wrong["dst_transaction"]["status_name"]=serde_json::json!("Preliminary");assert_eq!(receipt(&e,&wrong,&e.target_code_hash),None);
        let mut altered=e.clone();altered.signer="c".repeat(64);assert_eq!(receipt(&altered,&v,&e.target_code_hash),None);
        assert_eq!(receipt(&e,&Value::Null,&e.target_code_hash),None);
        assert_eq!(receipt(&e,&proof(&e,&p,false),&e.previous_code_hash),Some(Outcome::Rejected));
        assert_eq!(receipt(&e,&proof(&e,&p,false),&e.target_code_hash),None);
    }
    #[tokio::test] async fn lost_reply_and_restart_preserve_blocking_without_secret() {
        let dir=TestDir::new();let j=crate::market::MarketJournal::default();j.init(&dir.0).unwrap();let(e,_)=fixture();
        record(&j,e.clone(),async{assert!(j.ensure_clear(A).is_err());Err("timeout".into())}).await.unwrap();
        let restarted=crate::market::MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.upgrade_state(A).unwrap().blocked);assert!(restarted.begin_transfer(A).is_err());
        assert!(restarted.reserve_upgrade(e.clone()).is_err());
        let text=fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();for secret in ["password","secret","seed","body_boc"]{assert!(!text.contains(secret));}
        let mut done=e.clone();done.outcome=Outcome::Updated;restarted.finish_upgrade(done).unwrap();assert!(!restarted.upgrade_state(A).unwrap().blocked);
    }
    #[tokio::test] async fn persistence_failure_never_sends() {
        let(e,_)=fixture();let mut sent=false;assert!(record(&crate::market::MarketJournal::default(),e,async{sent=true;Ok("sent".into())}).await.is_err());assert!(!sent);
    }
    #[test] fn previous_journals_migrate_and_corruption_is_preserved() {
        let (e,_)=fixture();
        for version in 1..=25 {
            let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");
            fs::write(&path,serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap()).unwrap();
            let j=crate::market::MarketJournal::default();j.init(&dir.0).unwrap();j.reserve_upgrade(e.clone()).unwrap();
            let value:Value=serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();assert_eq!(value["version"],27);assert_eq!(value["entries"],serde_json::json!([]));
            assert!(j.ensure_clear(A).is_err());
        }
        let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");let mut bad=e;bad.target_code_hash="d".repeat(64);
        let bytes=serde_json::to_vec(&serde_json::json!({"version":26,"entries":[],"upgrade_entries":[bad]})).unwrap();fs::write(&path,&bytes).unwrap();
        assert!(crate::market::MarketJournal::default().init(&dir.0).is_err());assert_eq!(fs::read(path).unwrap(),bytes);
    }
    #[test] fn terminal_receipt_cannot_change_identity_or_return_to_pending() {
        let dir=TestDir::new();let j=crate::market::MarketJournal::default();j.init(&dir.0).unwrap();let (e,_)=fixture();j.reserve_upgrade(e.clone()).unwrap();
        let mut altered=e.clone();altered.previous_code_hash="d".repeat(64);altered.outcome=Outcome::Updated;assert!(j.finish_upgrade(altered).is_err());
        let mut done=e.clone();done.outcome=Outcome::Updated;j.finish_upgrade(done.clone()).unwrap();
        assert!(j.finish_upgrade(e).is_err());done.outcome=Outcome::Rejected;assert!(j.finish_upgrade(done).is_err());
    }
}
