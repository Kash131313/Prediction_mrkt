//! Confirms our signed owner call and its exact internal payment; never retries.
use super::*;
use crate::market::admin_withdraw::{self as withdrawal, WithdrawOperation, WithdrawOutcome};
use tvm_block::{CurrencyCollection, Deserializable, Message};
fn message(v: &Value) -> Option<Message> {
    let bytes = blockchain::b64_decode(v["boc"].as_str()?).ok()?;
    let cell = read_single_root_boc(&bytes).ok()?;
    if hex::encode(cell.repr_hash().as_slice()) != hash(v["id"].as_str()?)? {
        return None;
    }
    Message::construct_from_cell(cell).ok()
}
fn selected(root: &Value, e: &WithdrawOperation) -> Option<()> {
    let msg = message(root)?;
    let src = withdrawal::source(&e.quote.source).ok()?;
    if !msg.is_inbound_external() || msg.dst_ref()?.to_string() != src {
        return None;
    }
    let body = SliceData::load_cell(msg.body()?.into_cell()).ok()?;
    if hex::encode(body.cell().repr_hash().as_slice()) != e.body_hash {
        return None;
    }
    let (input, _, method) = withdrawal::abi(&e.quote.source);
    let abi = Contract::load(input.as_bytes()).ok()?;
    let decoded = abi.decode_input(body.clone(), false, false).ok()?;
    if decoded.function_name != method || decoded.tokens != withdrawal::input(&e.quote).ok()? {
        return None;
    }
    let (headers, _, _) =
        tvm_abi::Function::decode_header(abi.version(), body.clone(), abi.header(), false).ok()?;
    let pubkey = headers.iter().find_map(|t| match &t.value {
        tvm_abi::TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
        _ => None,
    })?;
    if hex::encode(pubkey) != e.signer {
        return None;
    }
    let (signature, data) =
        tvm_abi::Function::get_signature_data(abi.version(), body, Some(src.parse().ok()?)).ok()?;
    ed25519_dalek::VerifyingKey::from_bytes(&pubkey)
        .ok()?
        .verify_strict(
            &data,
            &ed25519_dalek::Signature::from_slice(&signature).ok()?,
        )
        .ok()?;
    Some(())
}
fn payment(v: &Value, e: &WithdrawOperation) -> Option<bool> {
    let msg = message(v)?;
    let src = withdrawal::source(&e.quote.source).ok()?;
    if !msg.is_internal() {
        return Some(false);
    }
    let header = msg.int_header()?;
    if header.bounced
        || header.bounce
        || msg.src_ref()?.to_string() != src
        || msg.dst_ref()?.to_string() != e.quote.dest
    {
        return Some(false);
    }
    if msg
        .body()
        .is_some_and(|s| s.remaining_bits() > 0 || s.remaining_references() > 0)
    {
        return Some(false);
    }
    let token = withdrawal::token_id(&e.quote.token).ok()?;
    let n = withdrawal::amount(&e.quote.amount).ok()?;
    let mut expected = CurrencyCollection::from_grams(
        tvm_block::Grams::new(if token == 0 {
            n
        } else {
            withdrawal::amount(&e.quote.attached_native).ok()?
        })
        .ok()?,
    );
    if token > 0 {
        expected.set_other(token, n).ok()?;
    }
    Some(msg.value()? == &expected)
}
fn liquidity_event(v: &Value, e: &WithdrawOperation) -> bool {
    if v["msg_type"].as_u64() != Some(2) {
        return false;
    }
    let Some(m) = message(v) else {
        return false;
    };
    if m.src_ref().map(ToString::to_string).as_deref() != withdrawal::source(&e.quote.source).ok() {
        return false;
    }
    let Some(body) = m
        .body()
        .and_then(|s| SliceData::load_cell(s.into_cell()).ok())
    else {
        return false;
    };
    let Ok(abi) = Contract::load(withdrawal::abi("exchange").0.as_bytes()) else {
        return false;
    };
    let Ok(event) = abi.event("LiquidityWithdrawn") else {
        return false;
    };
    let Ok(tokens) = event.decode_input(body, false) else {
        return false;
    };
    crate::market::tok_address(&tokens, "dest")
        .ok()
        .is_some_and(|v| same_address(&v, &e.quote.dest))
        && crate::market::tok_u64(&tokens, "tokenId").ok()
            == withdrawal::token_id(&e.quote.token).ok().map(u64::from)
        && crate::market::tok_u128(&tokens, "amount").ok()
            == withdrawal::amount(&e.quote.amount).ok()
}
pub(super) async fn receipt_with<F, Fut>(
    e: &WithdrawOperation,
    mut fetch: F,
) -> Result<Option<WithdrawOutcome>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    if !withdrawal::valid_entry(e) {
        return Ok(None);
    }
    let root = fetch(vec![e.message_id.clone()]).await?;
    if root.len() != 1
        || root[0]["id"].as_str() != Some(&e.message_id)
        || selected(&root[0], e).is_none()
    {
        return Ok(None);
    }
    let src = withdrawal::source(&e.quote.source)?;
    if !same_address(root[0]["dst"].as_str().unwrap_or(""), src)
        || root[0]["msg_type"].as_u64() != Some(1)
    {
        return Ok(None);
    }
    let Some(executed) = super::executed(&root[0], src) else {
        return Ok(None);
    };
    let Some(ids) = outgoing(&root[0]) else {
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
            .any(|(m, id)| m["id"].as_str() != Some(id.as_str()))
    {
        return Ok(None);
    }
    let mut payments = vec![];
    let mut liquidity = 0;
    for m in &events {
        if !same_address(m["src"].as_str().unwrap_or(""), src) || message(m).is_none() {
            return Ok(None);
        }
        match m["msg_type"].as_u64() {
            Some(0) => {
                if payment(m, e) != Some(true) {
                    return Ok(None);
                }
                payments.push(m);
            }
            Some(2) => {
                if e.quote.source == "exchange" && liquidity_event(m, e) {
                    liquidity += 1;
                }
            }
            _ => return Ok(None),
        }
    }
    if !executed {
        return Ok((payments.is_empty()).then_some(WithdrawOutcome::Rejected));
    }
    if payments.len() != 1 || e.quote.source == "exchange" && liquidity != 1 {
        return Ok(None);
    }
    let pay = payments[0];
    if super::executed(pay, &e.quote.dest) != Some(true) {
        return Ok(None);
    }
    Ok(Some(WithdrawOutcome::Delivered {
        payment_id: pay["id"].as_str().unwrap().into(),
    }))
}
async fn messages(ids: &[String]) -> Result<Vec<Value>, String> {
    let mut result = vec![];
    for batch in ids.chunks(QUERY_BATCH) {
        let query = messages_query(batch)?
            .replace("msg_type body value_other", "msg_type body boc value_other");
        let response = blockchain::graphql_query(blockchain::MAINNET_URL, &query).await?;
        let data = response["data"]["blockchain"]
            .as_object()
            .ok_or("WITHDRAW_READ")?;
        for (i, id) in batch.iter().enumerate() {
            let m = data.get(&format!("m{i}")).ok_or("WITHDRAW_READ")?;
            if !m.is_null() && m["id"].as_str().and_then(hash) != hash(id) {
                return Err("WITHDRAW_READ".into());
            }
            result.push(m.clone());
        }
    }
    Ok(result)
}
pub(in crate::market) async fn check(e: &WithdrawOperation) -> Option<WithdrawOutcome> {
    tokio::time::timeout(
        std::time::Duration::from_secs(15),
        receipt_with(e, |ids| async move { messages(&ids).await }),
    )
    .await
    .ok()?
    .ok()?
}
pub(in crate::market) async fn wait(e: &WithdrawOperation) -> Option<WithdrawOutcome> {
    tokio::time::timeout(std::time::Duration::from_secs(45), async {
        for i in 0..12 {
            if let Some(outcome) = check(e).await {
                return Some(outcome);
            }
            if i < 11 {
                tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            }
        }
        None
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::market::admin_withdraw::WithdrawQuote;
    use serde_json::json;
    use tvm_block::{ExtOutMessageHeader, InternalMessageHeader, MsgAddressExt, Serializable};
    use tvm_types::{BuilderData, IBitstring};
    fn packed(m: &Message) -> Value {
        let cell = m.serialize().unwrap();
        json!({"id":hex::encode(cell.repr_hash().as_slice()),"src":m.src_ref().map(ToString::to_string),"dst":m.dst_ref().map(ToString::to_string),"msg_type":if m.is_internal(){0}else if m.is_inbound_external(){1}else{2},"boc":blockchain::b64_encode(&tvm_types::write_boc(&cell).unwrap())})
    }
    fn payment_msg(q: &WithdrawQuote) -> Message {
        let token = withdrawal::token_id(&q.token).unwrap();
        let amount = withdrawal::amount(&q.amount).unwrap();
        let mut value = CurrencyCollection::from_grams(
            tvm_block::Grams::new(if token == 0 {
                amount
            } else {
                withdrawal::amount(&q.attached_native).unwrap()
            })
            .unwrap(),
        );
        if token > 0 {
            value.set_other(token, amount).unwrap();
        }
        Message::with_int_header(InternalMessageHeader::with_addresses_and_bounce(
            withdrawal::source(&q.source).unwrap().parse().unwrap(),
            q.dest.parse().unwrap(),
            value,
            false,
        ))
    }
    fn signal(q: &WithdrawQuote) -> Message {
        let abi = Contract::load(withdrawal::abi("exchange").0.as_bytes()).unwrap();
        let event = abi.event("LiquidityWithdrawn").unwrap();
        let mut prefix = BuilderData::new();
        prefix.append_u32(event.get_id()).unwrap();
        let n = |name, v, size| {
            Token::new(name, tvm_abi::TokenValue::Uint(tvm_abi::Uint::new(v, size)))
        };
        let tokens = vec![
            Token::new(
                "dest",
                tvm_abi::TokenValue::Address(q.dest.parse().unwrap()),
            ),
            n(
                "tokenId",
                withdrawal::token_id(&q.token).unwrap() as u128,
                32,
            ),
            n("amount", withdrawal::amount(&q.amount).unwrap(), 128),
            n("newBalance", 0, 128),
        ];
        let body = tvm_abi::TokenValue::pack_values_into_chain(
            &tokens,
            vec![prefix.into()],
            &event.abi_version,
        )
        .unwrap()
        .into_cell()
        .unwrap();
        let mut m = Message::with_ext_out_header(ExtOutMessageHeader::with_addresses(
            withdrawal::source("exchange").unwrap().parse().unwrap(),
            MsgAddressExt::AddrNone,
        ));
        m.set_body(SliceData::load_cell(body).unwrap());
        m
    }
    fn fixture(src: &str, token: &str, n: u128) -> (WithdrawOperation, Value, Vec<Value>) {
        let key = ed25519_dalek::SigningKey::from_bytes(&[71; 32]);
        let owner = hex::encode(key.verifying_key().to_bytes());
        let q = WithdrawQuote {
            source: src.into(),
            token: token.into(),
            amount: n.to_string(),
            dest: format!("0:{}", "f".repeat(64)),
            attached_native: if src == "msig" && token != "VMSHELL" {
                withdrawal::ATTACHED_NATIVE.to_string()
            } else {
                "0".into()
            },
            available: u128::MAX.to_string(),
            owner_pubkey: owner.clone(),
            source_code_hash: "b".repeat(64),
            recipient_code_hash: "c".repeat(64),
        };
        let (abi, _, method) = withdrawal::abi(src);
        let p = blockchain::prepare_external_message(
            withdrawal::source(src).unwrap(),
            abi,
            method,
            &withdrawal::input(&q).unwrap(),
            &hex::encode(key.to_bytes()),
            &owner,
            blockchain::DAPP_ID,
        )
        .unwrap();
        let msg =
            Message::construct_from_bytes(&blockchain::b64_decode(p.body_boc()).unwrap()).unwrap();
        let mut root = packed(&msg);
        let mut payments = vec![packed(&payment_msg(&q))];
        let payment = &mut payments[0];
        payment["dst_transaction"] = json!({"id":"d".repeat(64),"account_addr":q.dest,"in_msg":payment["id"],"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":[]});
        if src == "exchange" {
            payments.push(packed(&signal(&q)));
        }
        root["dst_transaction"] = json!({"id":"e".repeat(64),"account_addr":withdrawal::source(src).unwrap(),"in_msg":root["id"],"status_name":"Finalized","aborted":false,"compute":{"success":true},"out_msgs":payments.iter().map(|v|v["id"].clone()).collect::<Vec<_>>()});
        (
            WithdrawOperation {
                message_id: p.message_id,
                body_hash: p.body_hash,
                signer: owner,
                quote: q,
                expires_at: p.expires_at,
                created_at: 123,
                outcome: WithdrawOutcome::Pending,
            },
            root,
            payments,
        )
    }
    async fn evaluate(
        e: &WithdrawOperation,
        root: Value,
        events: Vec<Value>,
    ) -> Option<WithdrawOutcome> {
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
    #[tokio::test]
    async fn exact_signed_calls_require_their_own_delivered_currency_and_amount() {
        for src in ["msig", "exchange"] {
            for token in ["NACKL", "SHELL", "USDC"] {
                for amount in [1, 9_007_199_254_740_993, u128::MAX] {
                    let (e, r, m) = fixture(src, token, amount);
                    assert_eq!(
                        r["id"].as_str(),
                        Some(e.message_id.as_str()),
                        "root {src}/{token}/{amount}"
                    );
                    assert!(
                        selected(&r, &e).is_some(),
                        "selected {src}/{token}/{amount}"
                    );
                    assert_eq!(
                        payment(&m[0], &e),
                        Some(true),
                        "payment {src}/{token}/{amount}"
                    );
                    if src == "exchange" {
                        assert!(liquidity_event(&m[1], &e), "signal {src}/{token}/{amount}");
                    }
                    assert_eq!(
                        evaluate(&e, r, m.clone()).await,
                        Some(WithdrawOutcome::Delivered {
                            payment_id: m[0]["id"].as_str().unwrap().into()
                        })
                    );
                }
            }
        }
        let (e, r, m) = fixture("msig", "VMSHELL", 9_007_199_254_740_993);
        assert!(matches!(
            evaluate(&e, r, m).await,
            Some(WithdrawOutcome::Delivered { .. })
        ));
    }
    #[tokio::test]
    async fn transport_acceptance_and_final_source_do_not_prove_recipient_delivery() {
        let (e, r, m) = fixture("msig", "USDC", 2);
        for field in [
            "missing",
            "aborted",
            "unfinalized",
            "wrong-link",
            "wrong-account",
        ] {
            let mut events = m.clone();
            match field {
                "missing" => events[0]["dst_transaction"] = Value::Null,
                "aborted" => events[0]["dst_transaction"]["aborted"] = json!(true),
                "unfinalized" => events[0]["dst_transaction"]["status_name"] = json!("Pending"),
                "wrong-link" => events[0]["dst_transaction"]["in_msg"] = json!("a".repeat(64)),
                _ => {
                    events[0]["dst_transaction"]["account_addr"] =
                        json!(crate::blockchain::PM_ADDRESS)
                }
            };
            assert_eq!(evaluate(&e, r.clone(), events).await, None);
        }
    }
    #[tokio::test]
    async fn foreign_signed_inputs_message_identities_and_incomplete_outgoing_lists_stay_unknown() {
        let (e, r, m) = fixture("exchange", "USDC", 2);
        for field in [
            "root-id",
            "body-hash",
            "signer",
            "dest",
            "amount",
            "root-boc",
            "missing-event",
            "missing-payment",
            "outgoing",
        ] {
            let mut entry = e.clone();
            let mut root = r.clone();
            let mut events = m.clone();
            match field {
                "root-id" => root["id"] = json!("a".repeat(64)),
                "body-hash" => entry.body_hash = "a".repeat(64),
                "signer" => {
                    entry.signer = "a".repeat(64);
                    entry.quote.owner_pubkey = entry.signer.clone();
                }
                "dest" => entry.quote.dest = format!("0:{}", "a".repeat(64)),
                "amount" => entry.quote.amount = "1".into(),
                "root-boc" => root["boc"] = json!("broken"),
                "missing-event" => {
                    events.pop();
                }
                "missing-payment" => {
                    events.remove(0);
                }
                _ => root["dst_transaction"]["out_msgs"] = Value::Null,
            };
            assert_eq!(evaluate(&entry, root, events).await, None);
        }
    }
    #[tokio::test]
    async fn altered_partial_or_additional_currency_payments_cannot_confirm() {
        let (e, r, m) = fixture("msig", "USDC", 2);
        for variant in ["amount", "currency", "extra", "dest", "bounce", "body"] {
            let mut pay = payment_msg(&e.quote);
            match variant {
                "amount" => {
                    pay.value_mut().unwrap().set_other(3, 1).unwrap();
                }
                "currency" => {
                    *pay.value_mut().unwrap() =
                        CurrencyCollection::with_grams(withdrawal::ATTACHED_NATIVE as u64);
                    pay.value_mut().unwrap().set_other(2, 2).unwrap();
                }
                "extra" => {
                    pay.value_mut().unwrap().set_other(1, 1).unwrap();
                }
                "dest" => {
                    pay.int_header_mut().unwrap().dst =
                        crate::blockchain::PM_ADDRESS.parse().unwrap()
                }
                "bounce" => pay.int_header_mut().unwrap().bounced = true,
                _ => {
                    let mut b = BuilderData::new();
                    b.append_u8(1).unwrap();
                    pay.set_body(SliceData::load_builder(b).unwrap());
                }
            };
            let mut events = m.clone();
            let mut bad = packed(&pay);
            bad["dst_transaction"] = events[0]["dst_transaction"].clone();
            bad["dst_transaction"]["in_msg"] = bad["id"].clone();
            events[0] = bad;
            let mut root = r.clone();
            root["dst_transaction"]["out_msgs"] = json!([events[0]["id"]]);
            assert_eq!(evaluate(&e, root, events).await, None);
        }
    }
    #[tokio::test]
    async fn only_explicit_rejection_of_our_final_call_releases_the_guard() {
        let (e, mut r, _) = fixture("msig", "USDC", 2);
        r["dst_transaction"]["aborted"] = json!(true);
        r["dst_transaction"]["out_msgs"] = json!([]);
        assert_eq!(
            evaluate(&e, r.clone(), vec![]).await,
            Some(WithdrawOutcome::Rejected)
        );
        r["dst_transaction"]["status_name"] = json!("Pending");
        assert_eq!(evaluate(&e, r, vec![]).await, None);
    }
}
