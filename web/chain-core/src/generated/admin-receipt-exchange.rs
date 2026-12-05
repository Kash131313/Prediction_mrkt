use super::*;
use crate::exchange::EXCHANGE_ABI_JSON as ABI;
use crate::native_admin::actions::exchange_admin::{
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
        if crate::native_admin::actions::tok_bool(t, "enabled").ok()? {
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
