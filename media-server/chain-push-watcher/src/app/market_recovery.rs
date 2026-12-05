//! Narrow recovery when the index has lost an old receipt. Never infers payment
//! delivery, never submits a command, and only understands the pinned PM code.
use super::*;
use crate::blockchain;

struct Snapshot { fields: Vec<Token>, chain_time: u64 }
fn field<'a>(fields: &'a [Token], name: &str) -> Option<&'a TokenValue> {
    fields.iter().find(|t| t.name == name).map(|t| &t.value)
}
fn map_value<'a>(fields: &'a [Token], name: &str, key: u64) -> Option<&'a TokenValue> {
    let TokenValue::Map(_,_,values) = field(fields,name)? else { return None; };
    values.get(&key.to_string())
}
fn number(fields: &[Token], name: &str) -> Option<num_bigint::BigUint> {
    let TokenValue::Uint(value) = field(fields,name)? else { return None; };
    Some(value.number.clone())
}
fn expired(expires_at: u32, created_at: u64, chain_time: u64) -> bool {
    let Some(start) = expires_at.checked_sub(blockchain::EXTERNAL_MESSAGE_TTL_SECS) else { return false; };
    // This migration only understands the exact header window used by our app.
    created_at >= u64::from(start)*1000 && created_at < u64::from(start)*1000+1000
        && chain_time > u64::from(expires_at)+60
}
async fn snapshot() -> Option<Snapshot> {
    let query = format!(r#"{{blockchain{{account(account_id:"{DAPP_ID}",dapp_id:"{DAPP_ID}"){{info{{boc}}}} blocks(last:1){{edges{{node{{gen_utime}}}}}}}}}}"#);
    let trust: serde_json::Value = serde_json::from_str(include_str!("../../assets/wallet-registrar-trust.json")).ok()?;
    let expected = trust["marketCodeHash"].as_str()?;
    for endpoint in [blockchain::MAINNET_URL,blockchain::MAINNET_FALLBACK_URL] {
        let attempt = async {
            let response = blockchain::graphql_query(endpoint,&query).await.ok()?;
            let (account,_) = account_boc_from_response(&response,DAPP_ID).ok()?;
            if hex::encode(account.get_code_hash()?.as_slice()) != expected { return None; }
            let chain_time = response["data"]["blockchain"]["blocks"]["edges"][0]["node"]["gen_utime"].as_u64()?;
            let now = now_millis()/1000;
            if chain_time > now.saturating_add(30) || now.saturating_sub(chain_time)>120 { return None; }
            let abi = Contract::load(PM_ABI_JSON.as_bytes()).ok()?;
            let fields = abi.decode_storage_fields(SliceData::load_cell(account.get_data()?).ok()?,false).ok()?;
            Some(Snapshot{fields,chain_time})
        };
        if let Ok(Some(view)) = tokio::time::timeout(Duration::from_secs(6),attempt).await { return Some(view); }
    }
    None
}

fn observe_cancel(entry: &MarketOperation, view: &Snapshot) -> Option<MarketOutcome> {
    let request = entry.cancellation.as_ref()?;
    if !expired(entry.expires_at,entry.created_at,view.chain_time) || request.refund_mode!=3 { return None; }
    let TokenValue::Tuple(event) = map_value(&view.fields,"events",request.event_id)? else { return None; };
    let creator = tok_address(event,"creator").ok()?;
    if !creation_receipt::same_address(&creator,&entry.wallet)
        || tok_u64(event,"id").ok()? != request.event_id
        || tok_u8(event,"status").ok()? != 6 || tok_u8(event,"refundMode").ok()? != 3
        || tok_bool(event,"isPrivate").ok()? || tok_u32(event,"betCount").ok()? != 0 { return None; }
    for name in ["creatorDeposit","totalPool","privatePool","publicPool"] {
        if tok_u128(event,name).ok()? != 0 { return None; }
    }
    // An empty public event is already irreversibly cancelled. Its old cancel
    // call cannot spend another deposit or reopen betting. Do not claim credit.
    Some(MarketOutcome::CancellationObserved{event_id:request.event_id,refund_mode:3})
}
pub(super) async fn cancelled_state(entry: &MarketOperation) -> Option<MarketOutcome> {
    if entry.cancellation.is_none() { return None; }
    observe_cancel(entry,&snapshot().await?)
}

fn rejected_config(entry: &admin_config::ConfigOperation, view: &Snapshot) -> Option<ConfigOutcome> {
    if !expired(entry.expires_at,entry.created_at,view.chain_time) { return None; }
    let signed_window = u64::from(entry.expires_at.checked_sub(blockchain::EXTERNAL_MESSAGE_TTL_SECS)?)*1000;
    // In this pinned code, accepting a signed external call monotonically saves
    // its ABI time. A clock below the earliest possible signed time proves that
    // this request was never accepted; absence from the index alone proves none.
    if tok_u64(&view.fields,"_timestamp").ok()? >= signed_window { return None; }
    let signer = num_bigint::BigUint::parse_bytes(entry.signer.as_bytes(),16)?;
    if number(&view.fields,"_pubkey")? != signer { return None; }
    let TokenValue::Uint(current) = map_value(&view.fields,"config",u64::from(entry.key))? else { return None; };
    if current.number.to_string() != entry.old_value || entry.new_value==entry.old_value { return None; }
    Some(ConfigOutcome::Rejected)
}
pub(super) async fn config_not_executed(entry: &admin_config::ConfigOperation) -> Option<ConfigOutcome> {
    rejected_config(entry,&snapshot().await?)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn uint(name:&str,n:u128,bits:usize)->Token { Token::new(name,TokenValue::Uint(AbiUint::new(n,bits))) }
    fn config_view(timestamp:u64,time:u64)->Snapshot {
        let config = TokenValue::Map(tvm_abi::ParamType::Uint(32),tvm_abi::ParamType::Uint(256),
            [("64".into(),TokenValue::Uint(AbiUint::new(0,256)))].into_iter().collect());
        Snapshot{fields:vec![uint("_timestamp",timestamp.into(),64),uint("_pubkey",1,256),Token::new("config",config)],chain_time:time}
    }
    fn config()->admin_config::ConfigOperation {
        admin_config::ConfigOperation{message_id:"a".repeat(64),body_hash:"b".repeat(64),signer:format!("{:064x}",1),
            key:64,old_value:"0".into(),new_value:"1".into(),expires_at:1180,created_at:1_000_001,outcome:ConfigOutcome::Pending}
    }
    #[test] fn expired_is_not_enough_to_reject_an_admin_request() {
        let e=config();
        assert_eq!(rejected_config(&e,&config_view(999_999,1300)),Some(ConfigOutcome::Rejected));
        assert_eq!(rejected_config(&e,&config_view(1_000_001,1300)),None);
        assert_eq!(rejected_config(&e,&config_view(999_999,1180)),None);
        let mut wrong=e.clone();wrong.signer="2".repeat(64);
        assert_eq!(rejected_config(&wrong,&config_view(999_999,1300)),None);
        wrong=e.clone();wrong.created_at=900_000;
        assert_eq!(rejected_config(&wrong,&config_view(999_999,1300)),None);
        wrong=e;wrong.old_value="2".into();
        assert_eq!(rejected_config(&wrong,&config_view(999_999,1300)),None);
    }
    #[test] fn only_an_empty_irreversibly_cancelled_own_event_can_release_the_cancel_guard() {
        let wallet="0:1111111111111111111111111111111111111111111111111111111111111111";
        let entry:MarketOperation=serde_json::from_value(serde_json::json!({
            "message_id":"a".repeat(64),"wallet":wallet,"private":false,"deadline":0,"bet_token":1,
            "created_at":1000001,"expires_at":1180,"outcome":{"state":"pending"},
            "cancellation":{"event_id":73,"refund_mode":3}})).unwrap();
        let event=vec![uint("id",73,64),uint("status",6,8),uint("refundMode",3,8),uint("betCount",0,32),
            uint("creatorDeposit",0,128),uint("totalPool",0,128),uint("privatePool",0,128),uint("publicPool",0,128),
            Token::new("creator",TokenValue::Address(wallet.parse().unwrap())),Token::new("isPrivate",TokenValue::Bool(false))];
        let view=|event:Vec<Token>,time| Snapshot{fields:vec![Token::new("events",TokenValue::Map(
            tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
            [("73".into(),TokenValue::Tuple(event))].into_iter().collect()))],chain_time:time};
        assert_eq!(observe_cancel(&entry,&view(event.clone(),1300)),Some(MarketOutcome::CancellationObserved{event_id:73,refund_mode:3}));
        assert_eq!(observe_cancel(&entry,&view(event.clone(),1180)),None);
        for name in ["betCount","creatorDeposit","totalPool","privatePool","publicPool","status","refundMode","id"] {
            let mut wrong=event.clone();let field=wrong.iter_mut().find(|t|t.name==name).unwrap();
            if let TokenValue::Uint(n)=&mut field.value {n.number+=1u8;}
            assert_eq!(observe_cancel(&entry,&view(wrong,1300)),None,"{name}");
        }
        let mut wrong=entry.clone();wrong.wallet=PM_ADDRESS.into();
        assert_eq!(observe_cancel(&wrong,&view(event,1300)),None);
    }
}
