use super::*;
use crate::native_admin::actions::admin_config::{ConfigOperation, ConfigOutcome, LegacyConfigInput};
use ed25519_dalek::{Signature, VerifyingKey};
use tvm_abi::{Function, TokenValue};
use tvm_block::{Deserializable, Message};

fn body(message: &Value) -> Option<SliceData> {
    if !message["body"].is_null() {
        return SliceData::load_cell(
            read_single_root_boc(&blockchain::b64_decode(message["body"].as_str()?).ok()?).ok()?,
        ).ok();
    }
    // Official indexes can omit the separate body of an executed external
    // input. Recover it from the entire message, bound to its exact saved ID.
    // A malformed supplied body is still rejected, never silently replaced.
    let bytes = blockchain::b64_decode(message["boc"].as_str()?).ok()?;
    let cell = read_single_root_boc(&bytes).ok()?;
    if hex::encode(cell.repr_hash().as_slice()) != hash(message["id"].as_str()?)? {
        return None;
    }
    let raw = Message::construct_from_cell(cell).ok()?;
    if !raw.is_inbound_external() || raw.dst_ref()?.to_string() != PM_ADDRESS {
        return None;
    }
    SliceData::load_cell(raw.body()?.into_cell()).ok()
}
fn number(tokens: &[Token], name: &str) -> Option<String> {
    tokens.iter().find_map(|t| match &t.value {
        TokenValue::Uint(n) if t.name == name => Some(n.number.to_string()),
        _ => None,
    })
}
fn selected(
    root: &Value,
    key: u32,
    value: &str,
    known: Option<&ConfigOperation>,
    abi: &Contract,
) -> Option<String> {
    let input = body(root)?;
    if let Some(request) = known {
        if hex::encode(input.cell().repr_hash().as_slice()) != request.body_hash {
            return None;
        }
    } else {
        // Old JavaScript markers did not save a body hash. Require the entire
        // message BOC to link this body to the persisted message identity.
        let bytes = blockchain::b64_decode(root["boc"].as_str()?).ok()?;
        let cell = read_single_root_boc(&bytes).ok()?;
        if hex::encode(cell.repr_hash().as_slice()) != hash(root["id"].as_str()?)? {
            return None;
        }
        let message = Message::construct_from_cell(cell).ok()?;
        if !message.is_inbound_external()
            || message.dst_ref()?.to_string() != PM_ADDRESS
            || message.body()?.cell().repr_hash() != input.cell().repr_hash()
        {
            return None;
        }
    }
    let call = abi.decode_input(input.clone(), false, false).ok()?;
    if call.function_name != "setConfig"
        || number(&call.tokens, "key")? != key.to_string()
        || number(&call.tokens, "value")? != value
    {
        return None;
    }
    let (headers, _, _) =
        Function::decode_header(abi.version(), input.clone(), abi.header(), false).ok()?;
    let pubkey = headers.iter().find_map(|t| match &t.value {
        TokenValue::PublicKey(Some(k)) if t.name == "pubkey" => Some(*k),
        _ => None,
    })?;
    let signer = hex::encode(pubkey);
    if known.is_some_and(|r| r.signer != signer) {
        return None;
    }
    let (signature, data) =
        Function::get_signature_data(abi.version(), input, Some(PM_ADDRESS.parse().ok()?)).ok()?;
    VerifyingKey::from_bytes(&pubkey)
        .ok()?
        .verify_strict(&data, &Signature::from_slice(&signature).ok()?)
        .ok()?;
    Some(signer)
}
pub(super) async fn receipt_with<F, Fut>(
    id: &str,
    key: u32,
    value: &str,
    known: Option<&ConfigOperation>,
    mut fetch: F,
) -> Result<Option<ConfigOutcome>, String>
where
    F: FnMut(Vec<String>) -> Fut,
    Fut: std::future::Future<Output = Result<Vec<Value>, String>>,
{
    if hash(id).is_none() {
        return Ok(None);
    }
    let roots = fetch(vec![id.into()]).await?;
    if roots.len() != 1 {
        return Ok(None);
    }
    let root = &roots[0];
    if root["id"].as_str().and_then(hash) != hash(id)
        || root["msg_type"].as_u64() != Some(1)
        || !same_address(root["dst"].as_str().unwrap_or(""), PM_ADDRESS)
    {
        return Ok(None);
    }
    let abi = Contract::load(PM_ABI_JSON.as_bytes()).map_err(|_| "ADMIN_CONFIG_READ")?;
    let Some(signer) = selected(root, key, value, known, &abi) else {
        return Ok(None);
    };
    match executed(root, PM_ADDRESS) {
        Some(false) => return Ok(Some(ConfigOutcome::Rejected)),
        Some(true) => {}
        None => return Ok(None),
    }
    let Some(ids) = outgoing(root) else {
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
            .any(|(m, id)| m["id"].as_str().and_then(hash) != hash(id))
    {
        return Ok(None);
    }
    let mut change = None;
    for m in events {
        if !same_address(m["src"].as_str().unwrap_or(""), PM_ADDRESS) {
            return Ok(None);
        }
        if m["msg_type"].as_u64() == Some(0) {
            continue;
        }
        let Some(tokens) = event_tokens(&m, "ConfigChanged") else {
            return Ok(None);
        };
        let (Some(k), Some(old), Some(new), Some(actor)) = (
            number(&tokens, "key"),
            number(&tokens, "oldValue"),
            number(&tokens, "newValue"),
            number(&tokens, "changedBy"),
        ) else {
            return Ok(None);
        };
        if change.is_some()
            || k != key.to_string()
            || new != value
            || num_bigint::BigUint::parse_bytes(actor.as_bytes(), 10)
                != num_bigint::BigUint::parse_bytes(signer.as_bytes(), 16)
            || crate::native_admin::actions::admin_config::uint(&old).is_err()
        {
            return Ok(None);
        }
        change = Some(if known.is_some_and(|r| r.old_value != old) {
            ConfigOutcome::ConfigAppliedAfterChange {
                key,
                old_value: old,
                new_value: new,
            }
        } else {
            ConfigOutcome::ConfigApplied {
                key,
                old_value: old,
                new_value: new,
            }
        });
    }
    Ok(change)
}
