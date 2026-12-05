//! Strict, read-only transfer review. Submission and delivery are separate stages.
use super::*;
use wallet_overview::canonical;

pub const MAX_RECIPIENTS: usize = 100;
pub const REVIEW_SECONDS: u64 = 120;

#[derive(Debug, Clone, serde::Serialize)]
pub struct TransferReview {
    pub address: String,
    pub recipients: Vec<String>,
    pub token: String,
    pub batch_mode: bool,
    pub amount_each_nano: String,
    pub total_nano: String,
    pub available_nano: String,
    pub vmshell_nano: String,
    pub reserve_vmshell_nano: String,
    pub expires_at: u64,
    pub preview: bool,
}

pub fn units(value: &str) -> Result<u128, String> {
    if value.is_empty() || value.len() > 39 || !value.bytes().all(|c| c.is_ascii_digit())
        || (value.len() > 1 && value.starts_with('0')) {
        return Err("WALLET_TRANSFER_AMOUNT".into());
    }
    value.parse().map_err(|_| "WALLET_TRANSFER_AMOUNT".into())
}

pub fn wallet_address(address:&str)->Result<String,String>{canonical(address).map_err(|_|"WALLET_TRANSFER_WALLET".into())}

// Only recipient validation accepts other dApps. Owner/session validation
// remains strict; the contract's transfer ABI takes a global account address.
pub fn recipient_address(value: &str) -> Result<String,String> {
    let value=value.trim().to_ascii_lowercase();
    let id=if let Some((dapp,id))=value.split_once("::") {
        if dapp.len()!=64 || !dapp.bytes().all(|c|c.is_ascii_hexdigit()) || dapp=="0".repeat(64) {return Err("WALLET_TRANSFER_ADDRESS".into());}id
    } else {value.strip_prefix("0:").ok_or("WALLET_TRANSFER_ADDRESS")?};
    if id.len()!=64 || !id.bytes().all(|c|c.is_ascii_hexdigit()) || id=="0".repeat(64) {return Err("WALLET_TRANSFER_ADDRESS".into());}
    Ok(format!("0:{id}"))
}

pub fn intent(address: &str, recipients: &[String], token: &str, amount: &str)
    -> Result<(String, Vec<String>, u128, u128), String> {
    let sender = wallet_address(address)?;
    if !matches!(token, "NACKL" | "SHELL" | "USDC") { return Err("WALLET_TRANSFER_TOKEN".into()); }
    if recipients.is_empty() || recipients.len() > MAX_RECIPIENTS { return Err("WALLET_TRANSFER_COUNT".into()); }
    let each = units(amount)?;
    if each == 0 { return Err("WALLET_TRANSFER_AMOUNT".into()); }
    let total = each.checked_mul(recipients.len() as u128).ok_or("WALLET_TRANSFER_AMOUNT")?;
    let mut seen = std::collections::HashSet::new();
    let mut canonical_recipients = Vec::with_capacity(recipients.len());
    for value in recipients {
        let recipient = recipient_address(value)?;
        if recipient == sender { return Err("WALLET_TRANSFER_SELF".into()); }
        if !seen.insert(recipient.clone()) { return Err("WALLET_TRANSFER_DUPLICATE".into()); }
        canonical_recipients.push(recipient);
    }
    Ok((sender, canonical_recipients, each, total))
}

fn review(view: WalletOverview, recipients: &[String], token: &str, amount: &str, reserve: u128, now: u64)
    -> Result<TransferReview, String> {
    let (address, recipients, each, total) = intent(&view.address, recipients, token, amount)?;
    if view.status != "active" || view.preview { return Err("WALLET_TRANSFER_INACTIVE".into()); }
    let balances = view.balances.ok_or("WALLET_TRANSFER_READ")?;
    let available = units(match token { "NACKL" => &balances.nackl, "SHELL" => &balances.shell, _ => &balances.usdc })?;
    let vmshell = units(&balances.vmshell)?;
    if available < total { return Err("WALLET_TRANSFER_BALANCE".into()); }
    // An estimate is a required reserve, never a promise of the final fee.
    if reserve == 0 || vmshell <= reserve { return Err("WALLET_TRANSFER_RESERVE".into()); }
    let batch_mode = recipients.len() > 1;
    Ok(TransferReview { address, recipients, token: token.into(), amount_each_nano: each.to_string(),
        batch_mode, total_nano: total.to_string(), available_nano: available.to_string(), vmshell_nano: vmshell.to_string(),
        reserve_vmshell_nano: reserve.to_string(), expires_at: now.checked_add(REVIEW_SECONDS).ok_or("WALLET_TRANSFER_EXPIRED")?, preview: false })
}

pub fn now() -> Result<u64, String> {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs()).map_err(|_| "WALLET_TRANSFER_EXPIRED".into())
}

pub fn check_review(reserve: &str, expires_at: u64, current: &TransferReview, timestamp: u64) -> Result<(), String> {
    if timestamp >= expires_at || expires_at.saturating_sub(timestamp) > REVIEW_SECONDS { return Err("WALLET_TRANSFER_EXPIRED".into()); }
    if units(reserve)? < units(&current.reserve_vmshell_nano)? { return Err("WALLET_TRANSFER_CHANGED".into()); }
    Ok(())
}

pub fn check_key(secret: &str, public: &str) -> Result<(), String> {
    let bytes = zeroize::Zeroizing::new(hex::decode(secret).map_err(|_| "WALLET_TRANSFER_WALLET")?);
    let key = zeroize::Zeroizing::new(<[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| "WALLET_TRANSFER_WALLET")?);
    if hex::encode(ed25519_dalek::SigningKey::from_bytes(&key).verifying_key().as_bytes()) != public.to_ascii_lowercase() {
        return Err("WALLET_TRANSFER_WALLET".into());
    }
    Ok(())
}

async fn prepare_with<F, Fut, G, Gut>(address: &str, recipients: &[String], token: &str, amount: &str, batch: bool,
    read: F, fee: G) -> Result<TransferReview, String>
where F: FnOnce(String) -> Fut, Fut: std::future::Future<Output = Result<WalletOverview, String>>,
    G: FnOnce(String, bool, u16) -> Gut, Gut: std::future::Future<Output = Result<u128, String>> {
    let (address, recipients, _, _) = intent(address, recipients, token, amount)?;
    if !batch && recipients.len() != 1 { return Err("WALLET_TRANSFER_COUNT".into()); }
    let view = read(address.clone()).await.map_err(|_| "WALLET_TRANSFER_READ")?;
    if view.address != address { return Err("WALLET_TRANSFER_READ".into()); }
    if view.status != "active" { return Err("WALLET_TRANSFER_INACTIVE".into()); }
    let reserve = fee(address, batch, recipients.len() as u16).await.map_err(|_| "WALLET_TRANSFER_READ")?;
    let mut result = review(view, &recipients, token, amount, reserve, now()?)?;
    result.batch_mode = batch;
    Ok(result)
}

pub async fn prepare_owned(address: &str, public_key: &str, wallet_name: Option<&str>, recipients: &[String], token: &str, amount: &str, batch: bool) -> Result<TransferReview, String> {
    let (address,recipients,_,_)=intent(address,recipients,token,amount)?;
    if !batch && recipients.len()!=1 {return Err("WALLET_TRANSFER_COUNT".into());}
    // Ownership, balances and gas getter all use the SAME fresh account snapshot.
    // The getter is local execution; it must not download this account again.
    let mut snapshot=None;
    let view=tokio::time::timeout(Duration::from_secs(30),wallet_overview::read_checked_with(&address,
        |endpoint,query|async move {graphql_query(&endpoint,&query).await},
        |address,account|{wallet_activation::validate(account,address,public_key,wallet_name)?;snapshot=Some(account.clone());Ok(())}
    )).await.map_err(|_|"WALLET_TRANSFER_READ")?.map_err(|_|"WALLET_TRANSFER_READ")?;
    if view.status!="active" {return Err("WALLET_TRANSFER_INACTIVE".into());}
    let account=snapshot.ok_or("WALLET_TRANSFER_READ")?;
    let reserve=snapshot_reserve(&account,&address,batch,recipients.len())?;
    let mut result=review(view,&recipients,token,amount,reserve,now()?)?;result.batch_mode=batch;Ok(result)
}
fn snapshot_reserve(account:&Account,address:&str,batch:bool,count:usize)->Result<u128,String>{
    let input=if batch {vec![Token::new("recipientCount",TokenValue::Uint(AbiUint::new(count as u128,16)))]} else {vec![]};
    let method=if batch {"estimateBatchTransferGas"}else{"estimateWithdrawGas"};
    let tokens=crate::market::run_abi_getter_on_account(account,address,PN_ABI_JSON,PN_ABI_JSON,method,&input).map_err(|_|"WALLET_TRANSFER_READ")?;
    tok_u128(&tokens,"value0").map_err(|_|"WALLET_TRANSFER_READ".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "0:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    fn view() -> WalletOverview { WalletOverview { address: A.into(), status: "active".into(),
        balances: Some(wallet_overview::OverviewBalances { nackl: "9007199254740993".into(), shell: "1".into(), usdc: "2".into(), vmshell: "101".into() }),
        snapshot_hash: Some("c".repeat(64)), preview: false } }
    #[test]
    fn exact_units_total_and_currency_boundaries() {
        let r = review(view(), &[B.into()], "NACKL", "9007199254740993", 100, 10).unwrap();
        assert_eq!(r.total_nano, "9007199254740993"); assert_eq!(r.expires_at, 130);
        assert!(review(view(), &[B.into()], "NACKL", "9007199254740994", 100, 10).is_err());
        assert!(review(view(), &[B.into()], "USDC", "3", 100, 10).is_err());
        assert!(intent(A, &[B.into(), format!("0:{}", "c".repeat(64))], "USDC", &u128::MAX.to_string()).is_err());
    }
    #[test]
    fn network_recipients_accept_other_dapps_but_reject_zero_self_and_alias_duplicates() {
        for value in [A.into(), format!("0:{}", "0".repeat(64)), "-1:abcd".into()] {
            assert!(intent(A, &[value], "NACKL", "1").is_err());
        }
        assert!(intent(A, &[B.into(), format!("{DAPP_ID}::{}", "B".repeat(64))], "NACKL", "1").is_err());
        assert!(intent(A, &[], "NACKL", "1").is_err());
        assert!(intent(A, &vec![B.into(); 101], "NACKL", "1").is_err());
        let kash="84bb5b2fec770f0d56d5da4f74fc40d81a4b455c73049589e1024f97afb10557";
        assert_eq!(intent(A, &[format!("{kash}::{kash}")], "NACKL", "1").unwrap().1[0],format!("0:{kash}"));
        assert!(wallet_address(&format!("{kash}::{kash}")).is_err());
        assert_eq!(intent(A, &[B.to_ascii_uppercase()], "NACKL", "1").unwrap().1[0], B);
    }
    #[test]
    fn noncanonical_amounts_and_unavailable_wallets_fail_closed() {
        for value in ["+1", "01", "1e9", "1.0", "-1", "0", " 1", "340282366920938463463374607431768211456"] { assert!(intent(A, &[B.into()], "USDC", value).is_err()); }
        assert!(intent(A, &[B.into()], "VMSHELL", "1").is_err());
        for status in ["frozen", "absent", "uninitialized"] { let mut v = view(); v.status = status.into(); assert!(review(v, &[B.into()], "NACKL", "1", 100, 10).is_err()); }
        let mut v = view(); v.preview = true; assert!(review(v, &[B.into()], "NACKL", "1", 100, 10).is_err());
        let mut v = view(); v.balances = None; assert!(review(v, &[B.into()], "NACKL", "1", 100, 10).is_err());
    }
    #[test]
    fn reserve_expiry_and_changed_conditions_require_new_review() {
        assert!(review(view(), &[B.into()], "NACKL", "1", 101, 10).is_err());
        assert!(review(view(), &[B.into()], "NACKL", "1", 0, 10).is_err());
        let r = review(view(), &[B.into()], "NACKL", "1", 100, 10).unwrap();
        assert!(check_review("99", 130, &r, 11).is_err()); assert!(check_review("100", 130, &r, 130).is_err());
        assert!(check_review("100", 999, &r, 11).is_err()); assert!(check_review("100", 130, &r, 11).is_ok());
    }
    #[tokio::test]
    async fn invalid_intent_and_failed_snapshot_never_request_a_fee() {
        assert!(prepare_with(A, &[A.into()], "NACKL", "1", false,
            |_| async { panic!("must not read") }, |_,_,_| async { panic!("must not read fee") }).await.is_err());
        assert!(prepare_with(A, &[B.into()], "NACKL", "1", false,
            |_| async { Err("offline".into()) }, |_,_,_| async { panic!("must not read fee") }).await.is_err());
        assert!(prepare_with(A, &[B.into()], "NACKL", "1", false,
            |_| async { let mut v=view();v.status="frozen".into();Ok(v) }, |_,_,_| async { panic!("must not read fee") }).await.is_err());
    }
    #[tokio::test]
    async fn batch_of_one_uses_batch_fee_and_each_preparation_reads_fresh_data() {
        for batch in [false, true] {
            let r=prepare_with(A, &[B.into()], "NACKL", "1", batch,
                |address| async move { assert_eq!(address,A);Ok(view()) },
                |address,mode,count| async move { assert_eq!(address,A);assert_eq!(mode,batch);assert_eq!(count,1);Ok(100) }).await.unwrap();
            assert_eq!(r.batch_mode,batch);
        }
        assert!(prepare_with(A, &[B.into()], "NACKL", "1", false,
            |_| async { Ok(view()) }, |_,_,_| async { Err("missing getter".into()) }).await.is_err());
        assert!(prepare_with(A, &[B.into()], "NACKL", "1", false,
            |_| async { let mut v=view();v.balances.as_mut().unwrap().nackl="0".into();Ok(v) },
            |_,_,_| async { Ok(100) }).await.is_err());
    }
    #[test]
    fn a_switched_wallet_key_cannot_sign_the_previous_wallet_review() {
        let secret=hex::encode([1u8;32]);let public=hex::encode(ed25519_dalek::SigningKey::from_bytes(&[1u8;32]).verifying_key().as_bytes());
        assert!(check_key(&secret,&public).is_ok());assert!(check_key(&hex::encode([2u8;32]),&public).is_err());
        assert!(check_key("bad",&public).is_err());
    }
    #[tokio::test]
    async fn send_deadline_preserves_the_saved_intent_and_never_claims_a_failure(){
        let secret=hex::encode([1u8;32]);let signer=hex::encode(SigningKey::from_bytes(&[1u8;32]).verifying_key().as_bytes());
        let review=review(view(),&[B.into()],"NACKL","1",100,now().unwrap()).unwrap();
        let(e,_)=build(&review,&signer,&secret).unwrap();assert!((30..=31).contains(&(u64::from(e.expires_at)-e.created_at)));
        let dir=crate::atomic_file::tests::TestDir::new();let journal=crate::market::MarketJournal::default();journal.init(&dir.0).unwrap();
        let result=record_with_budget(&journal,e.clone(),std::future::pending::<Result<String,String>>(),Duration::from_millis(1)).await.unwrap();
        assert_eq!(result,e);assert!(journal.transfer_state(A).unwrap().blocked);assert!(result.execution.is_none());
        let restarted=crate::market::MarketJournal::default();restarted.init(&dir.0).unwrap();assert_eq!(restarted.transfer_state(A).unwrap().entries,vec![e]);
    }
    #[test]
    fn live_wallet_snapshot_calculates_single_and_batch_costs_without_fetching_or_changing_the_account(){
        let fixture:Value=serde_json::from_str(include_str!("../../../../tests/fixtures/jon-georgy-transfer-not-executed.json")).unwrap();
        let bytes=b64_decode(fixture.pointer("/accountResponse/data/blockchain/account/info/boc").unwrap().as_str().unwrap()).unwrap();
        let account=Account::construct_from_cell(read_single_root_boc(&bytes).unwrap()).unwrap();let before=account.serialize().unwrap();
        let address=account.get_addr().unwrap().to_string();
        let single=snapshot_reserve(&account,&address,false,1).unwrap();
        let batch=snapshot_reserve(&account,&address,true,2).unwrap();
        assert!(single>0);assert!(batch>single);assert_eq!(account.serialize().unwrap(),before);
    }

    fn recovery_entry(n:u8)->TransferOperation {
        TransferOperation{message_id:format!("{n:064x}"),body_hash:"d".repeat(64),signer:"e".repeat(64),wallet:A.into(),recipients:vec![B.into()],token:"NACKL".into(),amount_each_nano:"1".into(),batch_mode:false,expires_at:1030,created_at:1000,execution:None,progress:vec![RecipientProgress{address:B.into(),message_id:None,status:DeliveryStatus::Pending}],outcome:TransferOutcome::Pending}
    }
    fn save_sender_execution(journal:&crate::market::MarketJournal,n:u8){
        let mut e=recovery_entry(n);journal.reserve_transfer(e.clone()).unwrap();
        e.execution=Some(true);e.progress[0].message_id=Some(format!("{:064x}",u16::from(n)+256));journal.update_transfer(e).unwrap();
    }
    #[tokio::test]
    async fn recovery_prioritizes_unknown_sender_before_old_recipient_delivery(){
        let dir=crate::atomic_file::tests::TestDir::new();let journal=crate::market::MarketJournal::default();journal.init(&dir.0).unwrap();
        save_sender_execution(&journal,1);let fresh=recovery_entry(2);journal.reserve_transfer(fresh.clone()).unwrap();
        let state=recheck_with(&journal,A,|mut e|{let expected=fresh.message_id.clone();async move{
            assert_eq!(e.message_id,expected,"old recipient checks must not delay this sender proof");
            e.execution=Some(false);e.progress[0].status=DeliveryStatus::NotSent;e.outcome=TransferOutcome::Rejected;Some(e)
        }}).await.unwrap();
        assert!(!state.blocked);assert_eq!(state.entries[0].outcome,TransferOutcome::Pending);assert_eq!(state.entries[1].outcome,TransferOutcome::Rejected);
    }
    #[tokio::test]
    async fn recovery_rotates_a_bounded_batch_without_skipping_unresolved_recipients(){
        let dir=crate::atomic_file::tests::TestDir::new();let journal=crate::market::MarketJournal::default();journal.init(&dir.0).unwrap();for n in 1..=7{save_sender_execution(&journal,n);}
        let calls=std::sync::Mutex::new(Vec::new());
        for expected in [vec![1,2,3,4],vec![5,6,7,1]]{
            calls.lock().unwrap().clear();
            let state=recheck_with(&journal,A,|e|{calls.lock().unwrap().push(u8::from_str_radix(&e.message_id,16).unwrap());std::future::ready(None)}).await.unwrap();
            assert_eq!(*calls.lock().unwrap(),expected);assert!(!state.blocked);assert!(state.entries.iter().all(|e|e.outcome==TransferOutcome::Pending));
        }
    }
    #[tokio::test]
    async fn recovery_saves_fast_receipts_while_another_read_waits_and_shares_the_guard(){
        let dir=crate::atomic_file::tests::TestDir::new();let journal=crate::market::MarketJournal::default();journal.init(&dir.0).unwrap();for n in 1..=4{save_sender_execution(&journal,n);}
        let late=tokio::sync::Notify::new();let calls=std::sync::atomic::AtomicUsize::new(0);
        let recovery=recheck_with(&journal,A,|mut e|{let late=&late;let calls=&calls;async move{
            calls.fetch_add(1,std::sync::atomic::Ordering::SeqCst);if e.message_id==format!("{:064x}",1){late.notified().await;return None;}
            e.progress[0].status=DeliveryStatus::Credited;e.outcome=TransferOutcome::Delivered;Some(e)
        }});
        let observe=async{
            tokio::time::timeout(Duration::from_secs(2),async{loop{
                if journal.transfer_state(A).unwrap().entries.iter().filter(|e|e.outcome==TransferOutcome::Delivered).count()==3{break;}
                tokio::task::yield_now().await;
            }}).await.expect("one slow receipt must not hide fast verified results");
            recheck_with(&journal,A,|_|async{panic!("a second recovery must not start duplicate reads")}).await.unwrap();
            assert_eq!(calls.load(std::sync::atomic::Ordering::SeqCst),4);late.notify_one();
        };
        let (state,())=tokio::join!(recovery,observe);assert!(!state.unwrap().blocked);
    }

}

#[derive(Clone,Debug,serde::Serialize,serde::Deserialize,PartialEq)]
#[serde(rename_all="snake_case")]
pub enum TransferOutcome { Pending, Rejected, Delivered, Partial }
#[derive(Clone,Debug,serde::Serialize,serde::Deserialize,PartialEq)]
#[serde(rename_all="snake_case")]
pub enum DeliveryStatus { Pending, Credited, NotSent }
#[derive(Clone,Debug,serde::Serialize,serde::Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct RecipientProgress {pub address:String,pub message_id:Option<String>,pub status:DeliveryStatus}
#[derive(Clone,Debug,serde::Serialize,serde::Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct TransferOperation {
    pub message_id:String,pub body_hash:String,pub signer:String,pub wallet:String,
    pub recipients:Vec<String>,pub token:String,pub amount_each_nano:String,pub batch_mode:bool,
    pub expires_at:u32,pub created_at:u64,pub execution:Option<bool>,pub progress:Vec<RecipientProgress>,pub outcome:TransferOutcome,
}
#[derive(Clone,Debug,serde::Serialize)]
pub struct TransferState {pub entries:Vec<TransferOperation>,pub blocked:bool,pub other_pending:bool}
pub fn hash(value:&str)->bool {value.len()==64&&value.bytes().all(|c|c.is_ascii_hexdigit())&&value==value.to_ascii_lowercase()}
pub fn outcome(progress:&[RecipientProgress])->TransferOutcome {
    if progress.iter().all(|p|p.status==DeliveryStatus::Credited){TransferOutcome::Delivered}
    else if progress.iter().all(|p|p.status==DeliveryStatus::NotSent){TransferOutcome::Rejected}
    else if progress.iter().any(|p|p.status==DeliveryStatus::Pending){TransferOutcome::Pending}
    else {TransferOutcome::Partial}
}
pub fn valid_entry(e:&TransferOperation)->bool {
    let Ok((wallet,recipients,_,_))=intent(&e.wallet,&e.recipients,&e.token,&e.amount_each_nano) else{return false;};
    if wallet!=e.wallet||recipients!=e.recipients||!e.batch_mode&&recipients.len()!=1
        ||!hash(&e.message_id)||!hash(&e.body_hash)||!hash(&e.signer)||e.signer=="0".repeat(64)
        ||e.expires_at==0||e.created_at==0||e.progress.len()!=e.recipients.len()||outcome(&e.progress)!=e.outcome {return false;}
    let mut ids=std::collections::HashSet::new();
    for (p,address) in e.progress.iter().zip(&e.recipients) {
        if &p.address!=address||p.message_id.as_ref().is_some_and(|id|!hash(id)||id==&e.message_id||!ids.insert(id))
            ||p.status==DeliveryStatus::Credited&&p.message_id.is_none()
            ||p.status==DeliveryStatus::NotSent&&p.message_id.is_some()
            ||e.execution.is_none()&&(p.status!=DeliveryStatus::Pending||p.message_id.is_some()) {return false;}
    }
    true
}
pub fn input(e:&TransferOperation)->Result<(&'static str,Vec<Token>),String> {
    let (_,recipients,amount,_)=intent(&e.wallet,&e.recipients,&e.token,&e.amount_each_nano)?;
    let token_id=match e.token.as_str(){"NACKL"=>1,"SHELL"=>2,_=>3};
    let address=|value:&str|->Result<TokenValue,String>{Ok(TokenValue::Address(match value.parse::<MsgAddressInt>().map_err(|_|"WALLET_TRANSFER_ADDRESS")?{MsgAddressInt::AddrStd(a)=>MsgAddress::AddrStd(a),MsgAddressInt::AddrVar(a)=>MsgAddress::AddrVar(a)}))};
    let input=vec![if e.batch_mode{Token::new("recipients",TokenValue::Array(tvm_abi::ParamType::Address,recipients.iter().map(|a|address(a)).collect::<Result<_,_>>()?))}else{Token::new("dest",address(&recipients[0])?)},
        Token::new("tokenId",TokenValue::Uint(AbiUint::new(token_id,32))),
        Token::new(if e.batch_mode{"amountEach"}else{"amount"},TokenValue::Uint(AbiUint::new(amount,128)))];
    Ok((if e.batch_mode{"batchWithdraw"}else{"withdraw"},input))
}
pub fn build(review:&TransferReview,signer:&str,secret:&str)->Result<(TransferOperation,super::PreparedExternalMessage),String> {
    check_key(secret,signer)?;
    let mut e=TransferOperation{message_id:String::new(),body_hash:String::new(),signer:signer.to_ascii_lowercase(),wallet:review.address.clone(),recipients:review.recipients.clone(),token:review.token.clone(),amount_each_nano:review.amount_each_nano.clone(),batch_mode:review.batch_mode,expires_at:0,created_at:now()?,execution:None,
        progress:review.recipients.iter().map(|a|RecipientProgress{address:a.clone(),message_id:None,status:DeliveryStatus::Pending}).collect(),outcome:TransferOutcome::Pending};
    let (method,tokens)=input(&e)?;
    let prepared=super::prepare_external_message_with_ttl(&e.wallet,PN_ABI_JSON,method,&tokens,secret,signer,DAPP_ID,30).map_err(|_|"WALLET_TRANSFER_READ")?;
    e.message_id=prepared.message_id.clone();e.body_hash=prepared.body_hash.clone();e.expires_at=prepared.expires_at;
    if !valid_entry(&e){return Err("WALLET_TRANSFER_JOURNAL".into());}Ok((e,prepared))
}
// Reserve and persist under the same wallet lock as market payments before polling send.
pub async fn record<F>(journal:&crate::market::MarketJournal,e:TransferOperation,send:F)->Result<TransferOperation,String>
where F:std::future::Future<Output=Result<String,String>> {
    record_with_budget(journal,e,send,Duration::from_secs(30)).await
}
async fn record_with_budget<F>(journal:&crate::market::MarketJournal,e:TransferOperation,send:F,budget:Duration)->Result<TransferOperation,String>
where F:std::future::Future<Output=Result<String,String>> {
    journal.reserve_transfer(e.clone()).map_err(|_|"WALLET_TRANSFER_JOURNAL")?;
    tokio::pin!(send);
    let mut poll=tokio::time::interval(Duration::from_millis(500));
    let budget=tokio::time::sleep(budget);tokio::pin!(budget);
    loop {
        tokio::select! {
            _ = &mut budget => break, // Retain the durable intent; timeout is not a rejection.
            _ = &mut send => break,
            _ = poll.tick() => {
                // Independent receipt recovery can finish before the node's
                // HTTP response. Stop waiting; never build or resend an intent.
                let state=journal.transfer_state(&e.wallet)?;
                if state.entries.iter().any(|v|v.message_id==e.message_id&&v.execution.is_some()) {break;}
            }
        }
    }
    journal.transfer_state(&e.wallet)?.entries.into_iter().find(|v|v.message_id==e.message_id)
        .ok_or_else(||"WALLET_TRANSFER_JOURNAL".into())
}
pub async fn recheck(journal:&crate::market::MarketJournal,wallet:&str)->Result<TransferState,String> {
    recheck_with(journal,wallet,|e|async move{super::wallet_transfer_receipt::check(&e).await}).await
}
async fn recheck_with<F,Fut>(journal:&crate::market::MarketJournal,wallet:&str,check:F)->Result<TransferState,String>
where F:Fn(TransferOperation)->Fut,Fut:std::future::Future<Output=Option<TransferOperation>> {
    use futures_util::StreamExt;
    // Screen polling and app-wide recovery share one read, never competing reads.
    let Some(mut guard)=journal.transfer_recheck_guard() else{return journal.transfer_state(wallet);};
    let state=journal.transfer_state(wallet)?;
    let pending=state.entries.into_iter().filter(|e|e.outcome==TransferOutcome::Pending).collect::<Vec<_>>();
    // First resolve the request holding the wallet lock. Already proven sender
    // execution must not queue a new payment behind old recipient index reads.
    let selected=if let Some(e)=pending.iter().rev().find(|e|e.execution!=Some(true)) {
        vec![e.clone()]
    }else if pending.is_empty(){vec![]}else{
        let start=guard.as_ref().filter(|(owner,_)|owner==wallet)
            .and_then(|(_,id)|pending.iter().position(|e|&e.message_id==id)).map_or(0,|i|(i+1)%pending.len());
        pending.iter().cycle().skip(start).take(pending.len().min(4)).cloned().collect()
    };
    // Rotate even when a node has no new proof, so old unresolved recipients
    // cannot starve the rest. This cursor never authorizes or resends a payment.
    if let Some(last)=selected.last(){*guard=Some((wallet.to_owned(),last.message_id.clone()));}
    let mut reads=futures_util::stream::iter(selected.into_iter().map(check)).buffer_unordered(4);
    while let Some(result)=reads.next().await {
        if let Some(update)=result {journal.update_transfer(update)?;}
    }
    journal.transfer_state(wallet)
}
