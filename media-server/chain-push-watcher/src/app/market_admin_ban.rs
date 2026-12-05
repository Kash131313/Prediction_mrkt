//! Reviewed bans, durable receipts and read-only recovery. No stored reason or key.
use super::*;
use sha2::{Digest,Sha256};
use serde::{Serialize,Deserialize};

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanRequest {pub user:String,pub days:u32,pub permanent:bool,pub clear:bool,pub reason:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanBefore {pub permanent:bool,pub temp_ban_until:u32,pub reason_hash:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanQuote {pub request:BanRequest,pub previous:BanBefore,pub owner_pubkey:String,pub intent:BanIntent}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanIntent {pub user:String,pub days:u32,pub permanent:bool,pub clear:bool,pub reason_hash:String}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(tag="state",rename_all="snake_case",deny_unknown_fields)]
pub enum BanOutcome {Pending,Rejected,BanApplied {temp_ban_until:u32,permanent:bool}}
#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct BanOperation {pub message_id:String,pub body_hash:String,pub signer:String,pub intent:BanIntent,pub previous:BanBefore,pub expires_at:u32,pub created_at:u64,pub outcome:BanOutcome}
#[derive(Clone,Debug,Serialize)]
pub struct BanState {pub entries:Vec<BanOperation>,pub blocked:bool,pub unidentified:bool}
#[derive(Clone,Debug,Serialize)]
pub struct BanExecution {pub message_id:String,pub outcome:BanOutcome}
pub(super) fn digest(value:&str)->String {hex::encode(Sha256::digest(value.as_bytes()))}
fn hash(value:&str)->bool {value.len()==64&&value.bytes().all(|b|b.is_ascii_hexdigit())}
fn canonical(user:&str)->Result<String,String> {
    let wallet=catalog::canonical_wallet(user).map_err(|_|"ADMIN_BAN_INVALID")?.to_lowercase();
    make_addr_token("user",&wallet).map_err(|_|"ADMIN_BAN_INVALID")?;
    if is_zero_address(&wallet) {return Err("ADMIN_BAN_INVALID".into());}Ok(wallet)
}
fn parameters(days:u32,permanent:bool,clear:bool)->bool {
    if clear {days==0&&!permanent} else {days<=3650 && (permanent&&days==0 || !permanent&&days>0)}
}
pub(super) fn request(request:&BanRequest)->Result<BanRequest,String> {
    if !parameters(request.days,request.permanent,request.clear) || request.clear&&!request.reason.is_empty()
        || !request.clear&&(request.reason.trim().is_empty()||request.reason.chars().count()>200) {return Err("ADMIN_BAN_INVALID".into());}
    Ok(BanRequest{user:canonical(&request.user)?,..request.clone()})
}
pub(super) fn intent(r:&BanRequest)->BanIntent {BanIntent{user:r.user.clone(),days:r.days,permanent:r.permanent,clear:r.clear,reason_hash:digest(&r.reason)}}
pub(super) fn valid_entry(e:&BanOperation)->bool {
    if !hash(&e.message_id)||!hash(&e.body_hash)||!hash(&e.signer)||e.signer=="0".repeat(64)||e.expires_at==0
        || e.created_at==0 || !hash(&e.previous.reason_hash) || !hash(&e.intent.reason_hash)
        || canonical(&e.intent.user).ok().as_ref()!=Some(&e.intent.user)
        || !parameters(e.intent.days,e.intent.permanent,e.intent.clear)
        || e.intent.clear&&e.intent.reason_hash!=digest("") {return false;}
    match e.outcome {
        BanOutcome::Pending|BanOutcome::Rejected=>true,
        BanOutcome::BanApplied{temp_ban_until,permanent}=>permanent==e.intent.permanent &&
            if e.intent.days==0 {temp_ban_until==0}else{temp_ban_until>e.intent.days*86400},
    }
}
fn reason_from_snapshot(user:&str,get:&mut impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<String,String> {
    let tokens=get("marketBanReasons",&[])?;
    let token=tokens.iter().find(|t|t.name=="marketBanReasons").ok_or("ADMIN_BAN_READ")?;
    let TokenValue::Map(_,_,map)=&token.value else{return Err("ADMIN_BAN_READ".into());};
    match map.get(user) {None=>Ok(String::new()),Some(TokenValue::String(reason))=>Ok(reason.clone()),_=>Err("ADMIN_BAN_READ".into())}
}
pub(super) fn before(user:&str,get:&mut impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<(BanBefore,String),String> {
    let stats=get("getCreatorStats",&[make_addr_token("creator",user)?])?;
    let reason=reason_from_snapshot(user,get)?;
    let previous=BanBefore{permanent:tok_bool(&stats,"permanentBan")?,temp_ban_until:tok_u32(&stats,"tempBanUntil")?,reason_hash:digest(&reason)};
    Ok((previous,reason))
}
pub(super) fn quote_from_snapshot(r:&BanRequest,owner:String,mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<BanQuote,String> {
    let request=request(r)?;
    if !hash(&owner)||owner=="0".repeat(64) {return Err("ADMIN_BAN_READ".into());}
    let (previous,_)=before(&request.user,&mut get)?;
    // Expired bans may still have stored flags/reasons, so clearing is valid.
    if request.clear && previous.temp_ban_until==0&&!previous.permanent&&previous.reason_hash==digest("") {return Err("ADMIN_BAN_UNCHANGED".into());}
    Ok(BanQuote{intent:intent(&request),request,previous,owner_pubkey:owner})
}
pub(super) async fn quote(r:&BanRequest)->Result<BanQuote,String> {
    let r=request(r)?;let account=fetch_account_boc_mode(PM_ADDRESS,false).await.map_err(|_|"ADMIN_BAN_READ")?;
    let owner=pm_pubkey_from_account(&account).map_err(|_|"ADMIN_BAN_READ")?;
    tokio::task::spawn_blocking(move||quote_from_snapshot(&r,owner,|name,input|run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)))
        .await.map_err(|_|"ADMIN_BAN_READ".to_string())?.map_err(|e|if e.starts_with("ADMIN_BAN_"){e}else{"ADMIN_BAN_READ".into()})
}
pub(super) fn input(r:&BanRequest)->Result<(&'static str,Vec<Token>),String> {
    let mut tokens=vec![make_addr_token("user",&r.user)?];
    if r.clear {return Ok(("clearMarketBan",tokens));}
    tokens.extend([Token::new("tempBanDays",TokenValue::Uint(AbiUint::new(r.days as u128,32))),
        Token::new("permanentBan",TokenValue::Bool(r.permanent)),Token::new("reason",TokenValue::String(r.reason.clone()))]);
    Ok(("setMarketBan",tokens))
}
pub(super) fn validate_review(current:&BanQuote,reviewed:&BanQuote,signer:&str)->Result<(),String> {
    if current.owner_pubkey!=signer {return Err("ADMIN_BAN_OWNER".into());}
    if current!=reviewed {return Err("ADMIN_BAN_CHANGED".into());}Ok(())
}
pub(super) async fn execute(journal:&MarketJournal,key:&str,reviewed:&BanQuote)->Result<BanExecution,String> {
    journal.ensure_clear(PM_ADDRESS).map_err(|_|"ADMIN_BAN_BLOCKED")?;
    let bytes:[u8;32]=hex::decode(key).map_err(|_|"ADMIN_BAN_OWNER")?.try_into().map_err(|_|"ADMIN_BAN_OWNER")?;
    let signer=hex::encode(ed25519_dalek::SigningKey::from_bytes(&bytes).verifying_key().to_bytes());
    let current=quote(&reviewed.request).await?;validate_review(&current,reviewed,&signer)?;
    let (method,input)=input(&current.request)?;
    let prepared=crate::blockchain::prepare_external_message(PM_ADDRESS,PM_ABI_JSON,method,&input,key,&signer,DAPP_ID).map_err(|_|"ADMIN_BAN_READ")?;
    let entry=BanOperation{message_id:prepared.message_id.clone(),body_hash:prepared.body_hash.clone(),signer,intent:intent(&current.request),
        previous:current.previous,expires_at:prepared.expires_at,created_at:now_millis(),outcome:BanOutcome::Pending};
    record(journal,entry.clone(),crate::blockchain::send_prepared_message(&prepared),creation_receipt::wait_for_ban(&entry)).await
}
pub(super) async fn record<F,O>(journal:&MarketJournal,entry:BanOperation,send:F,observe:O)->Result<BanExecution,String>
where F:std::future::Future<Output=Result<String,String>>,O:std::future::Future<Output=Result<Option<BanOutcome>,String>> {
    journal.reserve_ban(entry.clone()).map_err(|_|"ADMIN_BAN_BLOCKED")?;
    let _=send.await;
    let outcome=observe.await.ok().flatten().unwrap_or(BanOutcome::Pending);
    if outcome!=BanOutcome::Pending {journal.finish_ban(&entry.message_id,outcome.clone())?;}
    Ok(BanExecution{message_id:entry.message_id,outcome})
}
pub(super) async fn recheck(journal:&MarketJournal)->Result<BanState,String> {
    let state=journal.ban_state()?;
    for entry in state.entries.iter().filter(|e|e.outcome==BanOutcome::Pending) {
        if let Some(outcome)=creation_receipt::recheck_ban(entry).await {journal.finish_ban(&entry.message_id,outcome)?;}
    }
    journal.ban_state()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    const A:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    fn r()->BanRequest {BanRequest{user:A.into(),days:30,permanent:false,clear:false,reason:"Reason ✓".into()}}
    fn entry(n:u8)->BanOperation {BanOperation{message_id:format!("{n:064x}"),body_hash:"b".repeat(64),signer:"c".repeat(64),intent:intent(&r()),previous:BanBefore{permanent:false,temp_ban_until:0,reason_hash:digest("")},expires_at:2000000000,created_at:123,outcome:BanOutcome::Pending}}
    fn get(name:&str,_:&[Token])->Result<Vec<Token>,String> {Ok(match name {
        "getCreatorStats"=>vec![Token::new("permanentBan",TokenValue::Bool(false)),Token::new("tempBanUntil",TokenValue::Uint(AbiUint::new(0,32)))],
        "marketBanReasons"=>vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Address,tvm_abi::ParamType::String,Default::default()))],
        _=>return Err("Unexpected getter".into()),
    })}
    #[test]
    fn strict_period_reason_address_and_review_checks() {
        let original=r();assert!(request(&original).is_ok());
        for reason in ["".into()," ".into(),"😀".repeat(201)] {assert!(request(&BanRequest{reason,..original.clone()}).is_err());}
        assert!(request(&BanRequest{reason:"😀".repeat(200),..original.clone()}).is_ok());
        for days in [0,3651,u32::MAX] {assert!(request(&BanRequest{days,..original.clone()}).is_err());}
        for user in ["invalid".into(),"0:".to_string()+&"0".repeat(64),format!("{}::{}","f".repeat(64),"1".repeat(64))] {assert!(request(&BanRequest{user,..original.clone()}).is_err());}
        assert!(request(&BanRequest{days:0,permanent:true,..original.clone()}).is_ok());
        assert!(request(&BanRequest{clear:true,days:0,reason:"".into(),..original.clone()}).is_ok());
        let q=quote_from_snapshot(&original,"c".repeat(64),get).unwrap();assert!(validate_review(&q,&q,&q.owner_pubkey).is_ok());
        let mut changed=q.clone();changed.previous.temp_ban_until=123;assert!(validate_review(&changed,&q,&q.owner_pubkey).is_err());
        assert!(validate_review(&q,&q,&"d".repeat(64)).is_err());
    }
    #[test]
    fn missing_snapshot_fields_fail_and_absent_restriction_cannot_be_cleared() {
        for name in ["getCreatorStats","marketBanReasons"] {assert!(quote_from_snapshot(&r(),"c".repeat(64),|n,i|if n==name {Ok(vec![])}else{get(n,i)}).is_err());}
        assert!(quote_from_snapshot(&BanRequest{clear:true,days:0,reason:"".into(),..r()},"c".repeat(64),get).is_err());
    }
    #[tokio::test]
    async fn record_survives_a_lost_reply_blocks_pm_and_never_sends_before_reservation() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();
        let result=record(&j,entry(1),async {assert!(j.ensure_clear(PM_ADDRESS).is_err());Err("reply lost".into())},async {Ok(None)}).await.unwrap();assert_eq!(result.outcome,BanOutcome::Pending);
        let raw=std::fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();assert!(!raw.contains("Reason ✓"));assert!(raw.contains("\"version\":27"));
        let restart=MarketJournal::default();restart.init(&dir.0).unwrap();assert!(restart.ban_state().unwrap().blocked);assert!(restart.config_state().unwrap().blocked);
        assert!(restart.reserve_ban(entry(2)).is_err());
        restart.finish_ban(&entry(1).message_id,BanOutcome::Rejected).unwrap();assert!(!restart.ban_state().unwrap().blocked);
        assert!(restart.finish_ban(&entry(1).message_id,BanOutcome::BanApplied{temp_ban_until:1900000000,permanent:false}).is_err());
        let mut sent=false;
        let failed=record(&MarketJournal::default(),entry(3),async {sent=true;Ok("sent".into())},async {Ok(None)}).await;
        assert!(failed.is_err());assert!(!sent);
    }
    #[test]
    fn bans_and_configs_share_the_atomic_pm_lock() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();
        let config=super::super::admin_config::ConfigOperation{message_id:"d".repeat(64),body_hash:"e".repeat(64),signer:"f".repeat(64),key:2010,old_value:"1".into(),new_value:"2".into(),expires_at:123,created_at:123,outcome:super::super::ConfigOutcome::Pending};
        j.reserve_ban(entry(1)).unwrap();assert!(j.reserve_config(config.clone()).is_err());j.finish_ban(&entry(1).message_id,BanOutcome::Rejected).unwrap();
        j.reserve_config(config).unwrap();assert!(j.reserve_ban(entry(2)).is_err());
    }
    #[test]
    fn old_versions_migrate_and_malformed_ban_records_preserve_the_original_file() {
        for version in 1..=21 {
            let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");std::fs::write(&path,serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap()).unwrap();
            let j=MarketJournal::default();j.init(&dir.0).unwrap();j.reserve_ban(entry(1)).unwrap();assert!(j.ban_state().unwrap().blocked);
        }
        for broken in 0..4 {
            let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");let mut e=entry(1);
            match broken {0=>e.intent.days=0,1=>e.intent.user="0:".to_string()+&"0".repeat(64),2=>e.intent.reason_hash="bad".into(),_=>e.outcome=BanOutcome::BanApplied{temp_ban_until:0,permanent:false}}
            let bytes=serde_json::to_vec(&serde_json::json!({"version":22,"entries":[],"ban_entries":[e]})).unwrap();std::fs::write(&path,&bytes).unwrap();
            let j=MarketJournal::default();assert!(j.init(&dir.0).is_err());assert_eq!(std::fs::read(path).unwrap(),bytes);
        }
    }
    #[test]
    fn concurrent_ban_reservations_allow_one_request() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();
        let success=std::thread::scope(|scope|{(1..=8).map(|n|{let j=&j;scope.spawn(move||j.reserve_ban(entry(n)).is_ok())}).collect::<Vec<_>>().into_iter().map(|h|h.join().unwrap()).filter(|ok|*ok).count()});assert_eq!(success,1);
    }
    #[test]
    fn unidentified_submission_survives_restart_and_blocks_all_pm_mutations() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();
        j.quarantine_ban().unwrap();
        let restart=MarketJournal::default();restart.init(&dir.0).unwrap();
        let state=restart.ban_state().unwrap();assert!(state.blocked&&state.unidentified);assert!(state.entries.is_empty());
        assert!(restart.ensure_clear(PM_ADDRESS).is_err());assert!(restart.config_state().unwrap().blocked);
        assert!(restart.reserve_ban(entry(1)).is_err());
        // Reading and re-opening never silently clear an untraceable submission.
        assert!(restart.ban_state().unwrap().unidentified);
    }

}
