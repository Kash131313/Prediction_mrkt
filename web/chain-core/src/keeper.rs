//! Сторож маркета (10.11.2026): внешние вызовы трёх публичных функций PM5, которые может
//! вызвать кто угодно и за газ которых платит сам контракт — continueAutoSettlement,
//! finalizeEvent, syncEvent. Подпись — одноразовым ключом сторожа (не владельца и не
//! пользователя): эти функции подпись не проверяют, ключ лишь нужен формату сообщения.
//! Другие функции и другие адреса здесь собрать нельзя.
use super::*;
use crate::blockchain::{PM_ABI_JSON, PM_ADDRESS};
const METHODS: [&str; 3] = ["continueAutoSettlement", "finalizeEvent", "syncEvent"];

fn build(v: &Value) -> Result<(tvm_types::BuilderData, Vec<u8>, [u8; 32], u32)> {
    let method = field(v, "method")?;
    if !METHODS.contains(&method) { return Err("KEEPER_METHOD".into()); }
    let event_id = v["eventId"].as_u64().filter(|n| *n > 0).ok_or("KEEPER_EVENT")?;
    let key: [u8; 32] = hex::decode(field(v, "publicKey")?).map_err(|_| "KEEPER_KEY")?.try_into().map_err(|_| "KEEPER_KEY")?;
    let now_ms = v["nowMs"].as_u64().filter(|n| *n > 1_700_000_000_000 && *n < 4_000_000_000_000).ok_or("KEEPER_TIME")?;
    let expires_at = u32::try_from(now_ms / 1000 + 60).map_err(|_| "KEEPER_TIME")?;
    let mut h = HashMap::new();
    h.insert("pubkey".into(), TokenValue::PublicKey(Some(key)));
    h.insert("time".into(), TokenValue::Time(now_ms));
    h.insert("expire".into(), TokenValue::Expire(expires_at));
    let c = Contract::load(PM_ABI_JSON.as_bytes()).map_err(fail)?;
    let f = c.function(method).map_err(fail)?;
    let input = Tokenizer::tokenize_all_params(&f.inputs, &json!({"eventId": event_id.to_string()})).map_err(fail)?;
    let (body, hash) = f.create_unsigned_call(&h, &input, false, true, Some(PM_ADDRESS.parse().map_err(fail)?)).map_err(fail)?;
    Ok((body, hash.to_vec(), key, expires_at))
}

pub(crate) fn prepare(v: &Value) -> Result<Value> {
    let (_, hash, _, expires_at) = build(v)?;
    Ok(json!({"hashToSign": hex::encode(hash), "expiresAt": expires_at}))
}

pub(crate) fn attach(v: &Value) -> Result<Value> {
    let (body, hash, key, expires_at) = build(v)?;
    let sig: [u8; 64] = hex::decode(field(v, "signature")?).map_err(|_| "INVALID_SIGNATURE")?.try_into().map_err(|_| "INVALID_SIGNATURE")?;
    ed25519_dalek::VerifyingKey::from_bytes(&key).map_err(fail)?
        .verify_strict(&hash, &ed25519_dalek::Signature::from_bytes(&sig)).map_err(|_| "INVALID_SIGNATURE")?;
    let c = Contract::load(PM_ABI_JSON.as_bytes()).map_err(fail)?;
    let body = tvm_abi::Function::fill_sign(c.version(), Some(&sig), Some(&key), body).map_err(fail)?.into_cell().map_err(fail)?;
    let mut msg = Message::with_ext_in_header(ExternalInboundMessageHeader { dst: PM_ADDRESS.parse().map_err(fail)?, ..Default::default() });
    msg.set_body(SliceData::load_cell(body).map_err(fail)?);
    let cell = msg.serialize().map_err(fail)?;
    Ok(json!({"messageId": hex::encode(cell.repr_hash().as_slice()), "expiresAt": expires_at,
        "body": blockchain::b64_encode(&write_boc(&cell).map_err(fail)?)}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_three_public_methods() {
        let base = json!({"eventId": 5, "publicKey": "11".repeat(32), "nowMs": 1_794_000_000_000u64});
        for m in METHODS { let mut v = base.clone(); v["method"] = json!(m); assert!(prepare(&v).is_ok(), "{m}"); }
        for m in ["upgradeCode", "setConfig", "claimWinnings"] { let mut v = base.clone(); v["method"] = json!(m); assert!(prepare(&v).is_err()); }
    }
}
