//! Authenticate the exact signed Exchange call and its linked contract signals.
use super::*;
use crate::exchange::EXCHANGE_ABI_JSON as ABI;
use crate::market::exchange_admin::{
    self as admin, ExchangeAdminOperation as Operation, ExchangeAdminOutcome as Outcome,
    ExchangeAdminRequest as Request,
};
use tvm_block::{Deserializable, Message};
fn message(v: &Value) -> Option<Message> {
    let cell = read_single_root_boc(&blockchain::b64_decode(v["boc"].as_str()?).ok()?).ok()?;
    if hex::encode(cell.repr_hash().as_slice()) != hash(v["id"].as_str()?)? {
        return None;
    }
    Message::construct_from_cell(cell).ok()
}
fn selected(v: &Value, e: &Operation) -> Option<()> {
    let m = message(v)?;
    if !m.is_inbound_external() || m.dst_ref()?.to_string() != admin::address() {
        return None;
    }
    let body = SliceData::load_cell(m.body()?.into_cell()).ok()?;
    if hex::encode(body.clone().into_cell().repr_hash().as_slice()) != e.body_hash {
        return None;
    }
    let abi = Contract::load(ABI.as_bytes()).ok()?;
    let call = abi.decode_input(body.clone(), false, false).ok()?;
    let (method, input) = admin::input(&e.quote.request).ok()?;
    if call.function_name != method || call.tokens != input {
        return None;
    }
    let (headers, _, _) =
        tvm_abi::Function::decode_header(abi.version(), body.clone(), abi.header(), false).ok()?;
    let key = headers.iter().find_map(|t| match &t.value {
        tvm_abi::TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
        _ => None,
    })?;
    if hex::encode(key) != e.signer
        || headers.iter().find_map(|t| match &t.value {
            tvm_abi::TokenValue::Expire(v) if t.name == "expire" => Some(*v),
            _ => None,
        })? != e.expires_at
    {
        return None;
    }
    let (signature, data) = tvm_abi::Function::get_signature_data(
        abi.version(),
        body,
        Some(admin::address().parse().ok()?),
    )
    .ok()?;
    ed25519_dalek::VerifyingKey::from_bytes(&key)
        .ok()?
        .verify_strict(
            &data,
            &ed25519_dalek::Signature::from_slice(&signature).ok()?,
        )
        .ok()?;
    Some(())
}
fn uint(t: &[Token], name: &str) -> Option<String> {
    t.iter().find_map(|t| match &t.value {
        tvm_abi::TokenValue::Uint(v) if t.name == name => Some(v.number.to_str_radix(10)),
        _ => None,
    })
}
fn expected(e: &Operation) -> Vec<(u32, String, String)> {
    let b = &e.quote.before;
    match &e.quote.request {
        Request::Rate { from, to, num, den } => vec![
            (40000 + from * 100 + to, b[1].clone(), num.clone()),
            (50000 + from * 100 + to, b[2].clone(), den.clone()),
        ],
        Request::Limits { from, to, min, max } => vec![
            (20000 + from * 100 + to, b[3].clone(), min.clone()),
            (30000 + from * 100 + to, b[4].clone(), max.clone()),
        ],
        Request::Enabled { from, to, enabled } => vec![(
            10000 + from * 100 + to,
            b[0].clone(),
            if *enabled { "1".into() } else { "0".into() },
        )],
        Request::Refill { threshold, amount } => vec![
            (5, b[0].clone(), threshold.clone()),
            (6, b[1].clone(), amount.clone()),
        ],
        Request::Sync { .. } => vec![],
    }
}
fn pair_values(t: &[Token]) -> Option<Vec<String>> {
    Some(vec![
        if crate::market::tok_bool(t, "enabled").ok()? {
            "1".into()
        } else {
            "0".into()
        },
        uint(t, "rateNum")?,
        uint(t, "rateDen")?,
        uint(t, "minAmount")?,
        uint(t, "maxAmount")?,
    ])
}
pub(super) async fn receipt_with<F, Fut>(
    e: &Operation,
    mut fetch: F,
) -> Result<Option<Outcome>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    if !admin::valid_entry(e) {
        return Ok(None);
    }
    let roots = fetch(vec![e.message_id.clone()]).await?;
    if roots.len() != 1
        || roots[0]["id"].as_str() != Some(&e.message_id)
        || roots[0]["msg_type"].as_u64() != Some(1)
        || !same_address(roots[0]["dst"].as_str().unwrap_or(""), admin::address())
        || selected(&roots[0], e).is_none()
    {
        return Ok(None);
    }
    match executed(&roots[0], admin::address()) {
        Some(false) => return Ok(Some(Outcome::Rejected)),
        Some(true) => {}
        None => return Ok(None),
    }
    let Some(ids) = outgoing(&roots[0]) else {
        return Ok(None);
    };
    let events = if ids.is_empty() {
        vec![]
    } else {
        fetch(ids.clone()).await?
    };
    if events.len() != ids.len()
        || events
            .iter()
            .zip(&ids)
            .any(|(v, id)| v["id"].as_str() != Some(id))
    {
        return Ok(None);
    }
    let abi = Contract::load(ABI.as_bytes()).map_err(|_| "EXCHANGE_ADMIN_READ")?;
    let wanted = expected(e);
    let mut seen = std::collections::HashSet::new();
    let mut pair_seen = false;
    let mut sync_seen = false;
    let mut changed = false;
    for v in events {
        let Some(m) = message(&v) else {
            return Ok(None);
        };
        if m.src_ref().map(ToString::to_string).as_deref() != Some(admin::address())
            || !same_address(v["src"].as_str().unwrap_or(""), admin::address())
        {
            return Ok(None);
        }
        if v["msg_type"].as_u64() == Some(0) && m.is_internal() {
            continue;
        }
        if v["msg_type"].as_u64() != Some(2) || !m.is_outbound_external() {
            return Ok(None);
        }
        let Some(body) = m.body() else {
            return Ok(None);
        };
        let Some(metadata) = v["body"]
            .as_str()
            .and_then(|v| blockchain::b64_decode(v).ok())
            .and_then(|v| read_single_root_boc(&v).ok())
        else {
            return Ok(None);
        };
        if body.clone().into_cell().repr_hash() != metadata.repr_hash() {
            return Ok(None);
        }
        if let Ok(tokens) = abi
            .event("ConfigChanged")
            .unwrap()
            .decode_input(body.clone(), false)
        {
            let (Some(key), Some(old), Some(new), Some(by)) = (
                uint(&tokens, "key").and_then(|v| v.parse::<u32>().ok()),
                uint(&tokens, "oldValue"),
                uint(&tokens, "newValue"),
                uint(&tokens, "changedBy"),
            ) else {
                return Ok(None);
            };
            let Some((_, expected_old, expected_new)) = wanted.iter().find(|(k, _, _)| *k == key)
            else {
                return Ok(None);
            };
            if !seen.insert(key)
                || &new != expected_new
                || BigUint::parse_bytes(by.as_bytes(), 10)
                    != BigUint::parse_bytes(e.signer.as_bytes(), 16)
            {
                return Ok(None);
            }
            changed |= &old != expected_old;
        } else if let Ok(tokens) = abi
            .event("PairConfigured")
            .unwrap()
            .decode_input(body.clone(), false)
        {
            let (from, to) = match &e.quote.request {
                Request::Rate { from, to, .. }
                | Request::Limits { from, to, .. }
                | Request::Enabled { from, to, .. } => (*from, *to),
                _ => return Ok(None),
            };
            let Some(values) = pair_values(&tokens) else {
                return Ok(None);
            };
            let mut target = e.quote.before.clone();
            match &e.quote.request {
                Request::Rate { num, den, .. } => {
                    target[1] = num.clone();
                    target[2] = den.clone();
                }
                Request::Limits { min, max, .. } => {
                    target[3] = min.clone();
                    target[4] = max.clone();
                }
                Request::Enabled { enabled, .. } => {
                    target[0] = if *enabled { "1".into() } else { "0".into() }
                }
                _ => {}
            }
            let selected = match e.quote.request {
                Request::Rate { .. } => vec![1, 2],
                Request::Limits { .. } => vec![3, 4],
                _ => vec![0],
            };
            if pair_seen
                || uint(&tokens, "pairKey") != Some((from * 100 + to).to_string())
                || uint(&tokens, "fromToken") != Some(from.to_string())
                || uint(&tokens, "toToken") != Some(to.to_string())
                || selected.iter().any(|i| values[*i] != target[*i])
            {
                return Ok(None);
            }
            changed |= values != target;
            pair_seen = true;
        } else if let Ok(tokens) = abi
            .event("LiquidityDeposited")
            .unwrap()
            .decode_input(body, false)
        {
            let Request::Sync { token } = e.quote.request else {
                return Ok(None);
            };
            let (Some(amount), Some(balance)) = (
                uint(&tokens, "amount").and_then(|v| admin::uint(&v).ok()),
                uint(&tokens, "newBalance").and_then(|v| admin::uint(&v).ok()),
            ) else {
                return Ok(None);
            };
            if sync_seen
                || uint(&tokens, "tokenId") != Some(token.to_string())
                || amount == 0
                || amount > balance
            {
                return Ok(None);
            }
            changed |= (balance - amount).to_string() != e.quote.before[0]
                || balance.to_string() != e.quote.before[1];
            sync_seen = true;
        } else {
            return Ok(None);
        }
    }
    let pair_required = matches!(
        e.quote.request,
        Request::Rate { .. } | Request::Limits { .. } | Request::Enabled { .. }
    );
    if seen.len() != wanted.len()
        || pair_seen != pair_required
        || sync_seen != matches!(e.quote.request, Request::Sync { .. })
    {
        return Ok(None);
    }
    Ok(Some(if changed {
        Outcome::AppliedAfterChange
    } else {
        Outcome::Applied
    }))
}
async fn messages(ids: &[String]) -> Result<Vec<Value>, String> {
    let mut result = vec![];
    for batch in ids.chunks(QUERY_BATCH) {
        let q = messages_query(batch)?
            .replace("msg_type body value_other", "msg_type body boc value_other");
        let response = blockchain::graphql_query(blockchain::MAINNET_URL, &q).await?;
        let data = response["data"]["blockchain"]
            .as_object()
            .ok_or("EXCHANGE_ADMIN_READ")?;
        for (i, id) in batch.iter().enumerate() {
            let v = data.get(&format!("m{i}")).ok_or("EXCHANGE_ADMIN_READ")?;
            if !v.is_null() && v["id"].as_str() != Some(id) {
                return Err("EXCHANGE_ADMIN_READ".into());
            }
            result.push(v.clone());
        }
    }
    Ok(result)
}
pub(in crate::market) async fn check(e: &Operation) -> Option<Outcome> {
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        receipt_with(e, |ids| async move { messages(&ids).await }),
    )
    .await
    .ok()?
    .ok()?
}
pub(in crate::market) async fn wait(e: &Operation) -> Result<Option<Outcome>, String> {
    tokio::time::timeout(std::time::Duration::from_secs(45), async {
        for attempt in 0..12 {
            if let Some(v) = check(e).await {
                return Ok(Some(v));
            }
            if attempt < 11 {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
        Ok(None)
    })
    .await
    .unwrap_or(Ok(None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::{AbiUint, Token, TokenValue};
    use serde_json::json;
    use tvm_block::{ExtOutMessageHeader, Serializable};
    use tvm_types::{BuilderData, IBitstring};
    fn packed(m: &Message) -> Value {
        let cell = m.serialize().unwrap();
        json!({"id":hex::encode(cell.repr_hash().as_slice()),"src":m.src_ref().map(ToString::to_string),"dst":m.dst_ref().map(ToString::to_string),"msg_type":if m.is_internal(){0}else if m.is_inbound_external(){1}else{2},"boc":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap()),"body":m.body().map(|b|blockchain::b64_encode(&tvm_types::write_boc(&b.into_cell()).unwrap()))})
    }
    fn u(name: &str, value: u128, size: usize) -> Token {
        Token::new(name, TokenValue::Uint(AbiUint::new(value, size)))
    }
    fn signal(name: &str, tokens: Vec<Token>) -> Value {
        let abi = Contract::load(ABI.as_bytes()).unwrap();
        let event = abi.event(name).unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let body =
            TokenValue::pack_values_into_chain(&tokens, vec![prefix.into()], &event.abi_version)
                .unwrap()
                .into_cell()
                .unwrap();
        let mut m = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
            admin::address().parse().unwrap(),
            Default::default(),
        ));
        m.set_body(SliceData::load_cell(body).unwrap());
        packed(&m)
    }
    fn fixture(r: Request) -> (Operation, Value, Vec<Value>) {
        let key = ed25519_dalek::SigningKey::from_bytes(&[28; 32]);
        let signer = hex::encode(key.verifying_key().to_bytes());
        let (method, input) = admin::input(&r).unwrap();
        let p = blockchain::prepare_external_message(
            admin::address(),
            ABI,
            method,
            &input,
            &hex::encode(key.to_bytes()),
            &signer,
            DAPP_ID,
        )
        .unwrap();
        let before = if matches!(r, Request::Refill { .. }) {
            vec!["5".into(), "20".into()]
        } else if matches!(r, Request::Sync { .. }) {
            vec!["10".into(), "30".into()]
        } else {
            vec!["0".into(), "1".into(), "2".into(), "0".into(), "0".into()]
        };
        let e = Operation {
            message_id: p.message_id.clone(),
            body_hash: p.body_hash.clone(),
            signer: signer.clone(),
            quote: crate::market::ExchangeAdminQuote {
                request: r.clone(),
                before,
                owner_pubkey: signer.clone(),
                code_hash: "a".repeat(64),
            },
            expires_at: p.expires_at,
            created_at: 123,
            outcome: Outcome::Pending,
        };
        let mut events = expected(&e)
            .into_iter()
            .map(|(k, old, new)| {
                signal(
                    "ConfigChanged",
                    vec![
                        u("key", k as u128, 32),
                        Token::new(
                            "oldValue",
                            TokenValue::Uint(AbiUint {
                                number: BigUint::parse_bytes(old.as_bytes(), 10).unwrap(),
                                size: 256,
                            }),
                        ),
                        Token::new(
                            "newValue",
                            TokenValue::Uint(AbiUint {
                                number: BigUint::parse_bytes(new.as_bytes(), 10).unwrap(),
                                size: 256,
                            }),
                        ),
                        Token::new(
                            "changedBy",
                            TokenValue::Uint(AbiUint {
                                number: BigUint::parse_bytes(signer.as_bytes(), 16).unwrap(),
                                size: 256,
                            }),
                        ),
                        u("ts", 1700000000, 32),
                    ],
                )
            })
            .collect::<Vec<_>>();
        match r {
            Request::Rate { from, to, .. }
            | Request::Limits { from, to, .. }
            | Request::Enabled { from, to, .. } => {
                let mut values = e.quote.before.clone();
                match &r {
                    Request::Rate { num, den, .. } => {
                        values[1] = num.clone();
                        values[2] = den.clone()
                    }
                    Request::Limits { min, max, .. } => {
                        values[3] = min.clone();
                        values[4] = max.clone()
                    }
                    Request::Enabled { enabled, .. } => {
                        values[0] = if *enabled { "1".into() } else { "0".into() }
                    }
                    _ => {}
                };
                events.push(signal(
                    "PairConfigured",
                    vec![
                        u("pairKey", (from * 100 + to) as u128, 32),
                        u("fromToken", from as u128, 32),
                        u("toToken", to as u128, 32),
                        Token::new("enabled", TokenValue::Bool(values[0] == "1")),
                        u("rateNum", admin::uint(&values[1]).unwrap(), 128),
                        u("rateDen", admin::uint(&values[2]).unwrap(), 128),
                        u("minAmount", admin::uint(&values[3]).unwrap(), 128),
                        u("maxAmount", admin::uint(&values[4]).unwrap(), 128),
                    ],
                ));
            }
            Request::Sync { token } => events.push(signal(
                "LiquidityDeposited",
                vec![
                    u("tokenId", token as u128, 32),
                    u("amount", 20, 128),
                    u("newBalance", 30, 128),
                ],
            )),
            _ => {}
        }
        let m =
            Message::construct_from_bytes(&blockchain::b64_decode(p.body_boc()).unwrap()).unwrap();
        let mut root = packed(&m);
        root["dst_transaction"] = json!({"id":"e".repeat(64),"account_addr":admin::address(),"in_msg":root["id"],"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":events.iter().map(|v|v["id"].clone()).collect::<Vec<_>>()});
        (e, root, events)
    }
    async fn evaluate(e: &Operation, root: Value, events: Vec<Value>) -> Option<Outcome> {
        receipt_with(e, |ids| {
            std::future::ready(Ok(if ids == vec![e.message_id.clone()] {
                vec![root.clone()]
            } else {
                events.clone()
            }))
        })
        .await
        .unwrap()
    }
    fn rate() -> Request {
        Request::Rate {
            from: 1,
            to: 3,
            num: "19".into(),
            den: "20000".into(),
        }
    }
    #[tokio::test]
    async fn all_five_owner_methods_require_their_own_signed_call_and_exact_signals() {
        for r in [
            rate(),
            Request::Limits {
                from: 3,
                to: 2,
                min: "1000".into(),
                max: "0".into(),
            },
            Request::Enabled {
                from: 2,
                to: 1,
                enabled: true,
            },
            Request::Refill {
                threshold: "6".into(),
                amount: "30".into(),
            },
            Request::Sync { token: 3 },
        ] {
            let (e, root, events) = fixture(r);
            assert_eq!(evaluate(&e, root, events).await, Some(Outcome::Applied));
        }
    }
    #[tokio::test]
    async fn foreign_tampered_incomplete_duplicate_and_nonfinal_receipts_never_confirm() {
        for variant in [
            "id",
            "boc",
            "hash",
            "signer",
            "expires",
            "request",
            "finality",
            "transaction",
            "outputs",
            "event",
            "eventbody",
            "duplicate",
            "silent",
            "type",
            "compute",
        ] {
            let (mut e, mut root, mut events) = fixture(rate());
            match variant {
                "id" => root["id"] = json!("a".repeat(64)),
                "boc" => root["boc"] = json!("bad"),
                "hash" => e.body_hash = "a".repeat(64),
                "signer" => e.signer = "b".repeat(64),
                "expires" => e.expires_at += 1,
                "request" => e.quote.request = rate_with("20"),
                "finality" => root["dst_transaction"]["status_name"] = json!("Proposed"),
                "transaction" => root["dst_transaction"]["in_msg"] = json!("f".repeat(64)),
                "outputs" => root["dst_transaction"]["out_msgs"] = Value::Null,
                "event" => events[0]["id"] = json!("a".repeat(64)),
                "eventbody" => events[0]["body"] = json!("bad"),
                "duplicate" => {
                    events.push(events[0].clone());
                    root["dst_transaction"]["out_msgs"] =
                        json!(events.iter().map(|v| v["id"].clone()).collect::<Vec<_>>());
                }
                "silent" => {
                    events.clear();
                    root["dst_transaction"]["out_msgs"] = json!([]);
                }
                "type" => root["msg_type"] = json!(0),
                "compute" => root["dst_transaction"]["compute"] = Value::Null,
                _ => unreachable!(),
            }
            assert_eq!(evaluate(&e, root, events).await, None, "{variant}");
        }
    }
    fn rate_with(num: &str) -> Request {
        Request::Rate {
            from: 1,
            to: 3,
            num: num.into(),
            den: "20000".into(),
        }
    }
    #[tokio::test]
    async fn a_final_rejection_is_not_an_unknown_or_expired_request() {
        let (e, mut root, events) = fixture(rate());
        root["dst_transaction"]["aborted"] = json!(true);
        assert_eq!(
            evaluate(&e, root.clone(), events.clone()).await,
            Some(Outcome::Rejected)
        );
        root["dst_transaction"]["status_name"] = json!("Proposed");
        assert_eq!(evaluate(&e, root, events).await, None);
    }
    #[tokio::test]
    async fn execution_after_a_concurrent_condition_change_is_explicit() {
        let (mut e, root, events) = fixture(rate());
        e.quote.before[1] = "9".into();
        assert_eq!(
            evaluate(&e, root, events).await,
            Some(Outcome::AppliedAfterChange)
        );
    }
    #[tokio::test]
    async fn authenticated_but_wrong_pair_and_config_signals_fail() {
        let (e, mut root, mut events) = fixture(rate());
        let (other, _, wrong) = fixture(rate_with("20"));
        assert_ne!(other.body_hash, e.body_hash);
        events[0] = wrong[0].clone();
        root["dst_transaction"]["out_msgs"] =
            json!(events.iter().map(|v| v["id"].clone()).collect::<Vec<_>>());
        assert_eq!(evaluate(&e, root, events).await, None);
    }
}
