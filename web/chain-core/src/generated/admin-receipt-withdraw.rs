use super::*;
use crate::native_admin::actions::admin_withdraw::{self as withdrawal, WithdrawOperation, WithdrawOutcome};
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
    crate::native_admin::actions::tok_address(&tokens, "dest")
        .ok()
        .is_some_and(|v| same_address(&v, &e.quote.dest))
        && crate::native_admin::actions::tok_u64(&tokens, "tokenId").ok()
            == withdrawal::token_id(&e.quote.token).ok().map(u64::from)
        && crate::native_admin::actions::tok_u128(&tokens, "amount").ok()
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
