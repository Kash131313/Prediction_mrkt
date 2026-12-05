const DOMAIN: &str = "#4ALL notification device proof\n";
const PREFS: &[&str] = &[
    "myDispute",
    "eventResult",
    "newEvent",
    "newSecondaryListing",
    "creatorDeadline",
    "privateBet",
    "winnings",
    "secondarySale",
    "secondaryPurchase",
    "incomingTransfer",
    "privateBetPublicRequest",
    "appUpdate",
];
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Proof {
    version: u8,
    origin: String,
    dapp: String,
    wallet_code_hash: String,
    challenge_id: String,
    public_key: String,
    wallet_name: String,
    wallet_address: String,
    token_hash: String,
    secret_hash: String,
    locale: String,
    preferences: Value,
    expires_at: u64,
}
fn check_proof(
    message: &str,
    info: &WalletInfo,
    base: &str,
    token: &str,
    secret: &str,
    locale: &str,
    preferences: &Value,
    time: u64,
    identity_code: &str,
) -> Result<Proof, String> {
    if message.len() > 4096 {
        return Err("PUSH_CONTEXT".into());
    }
    let p: Proof = serde_json::from_str(message.strip_prefix(DOMAIN).ok_or("PUSH_CONTEXT")?)
        .map_err(|_| "PUSH_CONTEXT")?;
    let name = info.wallet_name.as_deref().ok_or("PUSH_IDENTITY")?;
    if p.version != 1
        || p.origin != origin(base)?
        || p.dapp != crate::blockchain::DAPP_ID
        || p.wallet_code_hash != identity_code
        || p.public_key != info.public_key
        || p.wallet_name != name
        || p.wallet_address != wallet(info)?
        || !hex64(&p.challenge_id)
        || p.token_hash != hash(token)
        || p.secret_hash != hash(secret)
        || p.locale != locale
        || p.preferences != prefs(preferences)?
        || p.expires_at <= time
        || p.expires_at > time.saturating_add(180000)
    {
        return Err("PUSH_CONTEXT".into());
    }
    // Verify canonical JSON field order/encoding without using Map key order.
    let prefix=format!("{DOMAIN}{{\"version\":1,\"origin\":{},\"dapp\":{},\"walletCodeHash\":{},\"challengeId\":{},\"publicKey\":{},\"walletName\":{},\"walletAddress\":{},\"tokenHash\":{},\"secretHash\":{},\"locale\":{},\"preferences\":{{",json!(p.origin),json!(p.dapp),json!(p.wallet_code_hash),json!(p.challenge_id),json!(p.public_key),json!(p.wallet_name),json!(p.wallet_address),json!(p.token_hash),json!(p.secret_hash),json!(p.locale));
    let fields = PREFS
        .iter()
        .map(|k| format!("{}:{}", json!(k), p.preferences[*k]))
        .collect::<Vec<_>>()
        .join(",");
    let expected = format!("{prefix}{fields}}},\"expiresAt\":{}}}", p.expires_at);
    if message != expected {
        return Err("PUSH_CONTEXT".into());
    }
    Ok(p)
}fn hex64(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        && s != "0".repeat(64)
}
fn prefs(value: &Value) -> Result<Value, String> {
    if !value.is_object() {
        return Err("PUSH_INVALID_PREFERENCES".into());
    }
    let mut result = serde_json::Map::new();
    for k in PREFS {
        let v = value
            .get(*k)
            .map(|v| v.as_bool().ok_or("PUSH_INVALID_PREFERENCES"))
            .transpose()?
            .unwrap_or(true);
        result.insert(k.to_string(), json!(v));
    }
    Ok(Value::Object(result))
}
