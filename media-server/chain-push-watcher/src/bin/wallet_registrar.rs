//! Isolated registrar adapter. Only activateNamedWallet can be signed/sent.
//! JSON input is bounded; seeds/passwords/root-admin commands are never accepted.
#![allow(dead_code)]
#[path = "../app/atomic_file.rs"]
mod atomic_file;
#[path = "../app/blockchain.rs"]
mod blockchain;
#[path = "../app/exchange.rs"]
mod exchange;
#[path = "../app/market.rs"]
mod market;
#[path = "../app/operation_scope.rs"]
mod operation_scope;
#[path = "../wallet_registrar_receipt.rs"]
mod receipt;
use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::SigningKey;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{fs, io::Read, path::Path};
use tvm_abi::{Contract, Function, Token, TokenValue};
use tvm_block::{Deserializable, Message};
use tvm_types::read_single_root_boc;
use zeroize::Zeroizing;
const ABI: &str = include_str!("../../../wallet-registrar/activation-abi.json");
pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    Err("Direct node adapter".into())
}
pub(crate) fn resolve_url(base: &str, raw: &str) -> Result<String, String> {
    reqwest::Url::parse(base)
        .and_then(|u| u.join(raw))
        .map(|u| u.to_string())
        .map_err(|_| "INVALID_URL".into())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    public: PublicConfig,
    data_directory: String,
    adapter_binary: String,
    key_file: String,
    enabled: bool,
    port: u16,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PublicConfig {
    origin: String,
    market: String,
    dapp: String,
    market_code_hash: String,
    wallet_code_hash: String,
    registrar_public_key: String,
    daily_limit: u32,
    challenge_seconds: u16,
    max_records: u32,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    action: String,
    public_key: Option<String>,
    wallet_name: Option<String>,
    address: Option<String>,
    message: Option<SignedMessage>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SignedMessage {
    message_id: String,
    body: String,
    expires_at: u32,
    market: String,
    dapp: String,
    address: String,
    public_key: String,
    wallet_name: String,
    registrar_public_key: String,
}
fn check(c: &PublicConfig) -> Result<(), String> {
    if c.market != blockchain::PM_ADDRESS
        || c.dapp != blockchain::DAPP_ID
        || c.wallet_code_hash != blockchain::pn_creation_code_hash()?
        || c.registrar_public_key.len() != 64
    {
        return Err("CODE_MISMATCH".into());
    }
    Ok(())
}
fn identity(key: &str, name: &str, address: Option<&str>) -> Result<String, String> {
    blockchain::validate_activation_request(key, Some(name), key, Some(name))?;
    let bytes = <[u8; 32]>::try_from(
        hex::decode(key)
            .map_err(|_| "WALLET_ACTIVATION_IDENTITY")?
            .as_slice(),
    )
    .map_err(|_| "WALLET_ACTIVATION_IDENTITY")?;
    let mut y = bytes;
    y[31] &= 0x7f;
    if num_bigint::BigUint::from_bytes_le(&y)
        >= (num_bigint::BigUint::from(1u32) << 255usize) - num_bigint::BigUint::from(19u32)
    {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    if ed25519_dalek::VerifyingKey::from_bytes(&bytes)
        .map_err(|_| "WALLET_ACTIVATION_IDENTITY")?
        .is_weak()
    {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    blockchain::wallet_name_hash(name)?;
    let result = blockchain::compute_note_address_with_name(key, name)?.0;
    if address.is_some_and(|a| a != result) {
        return Err("WALLET_ACTIVATION_IDENTITY".into());
    }
    Ok(result)
}
fn uint(tokens: &[Token], name: &str) -> Result<num_bigint::BigUint, String> {
    tokens
        .iter()
        .find_map(|t| {
            if t.name == name {
                if let TokenValue::Uint(u) = &t.value {
                    Some(u.number.clone())
                } else {
                    None
                }
            } else {
                None
            }
        })
        .ok_or("CODE_MISMATCH".into())
}
/// Срок действия сообщения активации, секунд.
const ACTIVATION_MESSAGE_TTL_SECS: u32 = 40;
async fn configured(c: &PublicConfig) -> Result<(), String> {
    if market::get_pn_onchain_code_hash(&c.market).await? != c.market_code_hash {
        return Err("CODE_MISMATCH".into());
    }
    let mut decode: Value = serde_json::from_str(ABI).map_err(|_| "CODE_MISMATCH")?;
    decode["version"] = json!("2.1");
    let v = market::run_abi_getter_generic(
        &c.market,
        ABI,
        &decode.to_string(),
        "getWalletRegistrar",
        &[],
    )
    .await?;
    let expected = num_bigint::BigUint::parse_bytes(c.registrar_public_key.as_bytes(), 16)
        .ok_or("CODE_MISMATCH")?;
    let hash = num_bigint::BigUint::parse_bytes(c.wallet_code_hash.as_bytes(), 16)
        .ok_or("CODE_MISMATCH")?;
    if uint(&v, "registrarPubkey")? != expected
        || uint(&v, "walletCodeHash")? != hash
        || uint(&v, "dailyLimit")? != c.daily_limit.into()
        || uint(&v, "initialBalance")? == 0u32.into()
        || uint(&v, "initialBalance")? > 1_000_000_000_000u64.into()
    {
        return Err("CODE_MISMATCH".into());
    }
    Ok(())
}
async fn inspect(c: &PublicConfig, key: &str, name: &str, address: &str) -> Result<Value, String> {
    configured(c).await?;
    let registered = match market::resolve_wallet_name(name).await {
        Ok(registered) if registered != address => return Err("NAME_CONFLICT".into()),
        Ok(_) => true,
        Err(e) if e == "WALLET_NAME_NOT_REGISTERED" => false,
        Err(e) => return Err(e),
    };
    let view =
        blockchain::get_registration_overview(address, key, name, &c.wallet_code_hash).await?;
    if view.status == "active" && !registered {
        return Err("NAME_CONFLICT".into());
    }
    Ok(
        json!({"state":view.status,"nameRegistered":registered,"address":view.address,"publicKey":key,"walletName":name,"market":c.market,"dapp":c.dapp,"codeHash":c.wallet_code_hash,"constructorDone":view.status=="active","snapshotHash":view.snapshot_hash}),
    )
}
fn key_file(path: &str, expected: &str) -> Result<Zeroizing<String>, String> {
    #[cfg(unix)]
    use std::os::unix::fs::PermissionsExt;
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err("INVALID_KEY_FILE".into());
    }
    let st = fs::symlink_metadata(path).map_err(|_| "INVALID_KEY_FILE")?;
    if !st.is_file() || st.file_type().is_symlink() || st.len() > 256 {
        return Err("INVALID_KEY_FILE".into());
    }
    // Root-owned 0640 is intentional: only the dedicated service group may
    // read; group writes/execution and any access for other users are refused.
    #[cfg(unix)]
    if st.permissions().mode() & 0o027 != 0 {
        return Err("INVALID_KEY_FILE".into());
    }
    let text = Zeroizing::new(fs::read_to_string(path).map_err(|_| "INVALID_KEY_FILE")?);
    let bytes = Zeroizing::new(hex::decode(text.trim()).map_err(|_| "INVALID_KEY_FILE")?);
    let seed =
        Zeroizing::new(<[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| "INVALID_KEY_FILE")?);
    if hex::encode(SigningKey::from_bytes(&seed).verifying_key().to_bytes()) != expected {
        return Err("REGISTRAR_KEY_MISMATCH".into());
    }
    Ok(Zeroizing::new(text.trim().to_string()))
}
fn verify_message(
    c: &PublicConfig,
    m: &SignedMessage,
) -> Result<blockchain::PreparedExternalMessage, String> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| "INVALID_CLOCK")?
        .as_secs();
    verify_message_at(c, m, Some(now))
}
// Archived signatures remain verifiable after expiry. This entry never sends;
// live send/prepare always use the bounded TTL above.
fn verify_message_at(
    c: &PublicConfig,
    m: &SignedMessage,
    send_time: Option<u64>,
) -> Result<blockchain::PreparedExternalMessage, String> {
    identity(&m.public_key, &m.wallet_name, Some(&m.address))?;
    if m.market != c.market
        || m.dapp != c.dapp
        || send_time.is_some() && m.registrar_public_key != c.registrar_public_key
        || m.expires_at == 0
        || send_time
            .is_some_and(|now| m.expires_at as u64 <= now || m.expires_at as u64 > now + 180)
        || m.body.len() > 262144
    {
        return Err("INVALID_PREPARED_MESSAGE".into());
    }
    let cell = read_single_root_boc(
        &STANDARD
            .decode(&m.body)
            .map_err(|_| "INVALID_PREPARED_MESSAGE")?,
    )
    .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    if hex::encode(cell.repr_hash().as_slice()) != m.message_id {
        return Err("INVALID_PREPARED_MESSAGE".into());
    }
    let msg = Message::construct_from_cell(cell).map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    if msg
        .ext_in_header()
        .is_none_or(|h| h.dst.to_string() != c.market)
        || msg.state_init().is_some()
    {
        return Err("INVALID_PREPARED_MESSAGE".into());
    }
    let body = msg.body().ok_or("INVALID_PREPARED_MESSAGE")?;
    let abi = Contract::load(ABI.as_bytes()).map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    let f = abi
        .function("activateNamedWallet")
        .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    let tokens = f
        .decode_input(body.clone(), false, false)
        .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    let expected = vec![
        Token::new(
            "ownerPubkey",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::parse_bytes(m.public_key.as_bytes(), 16)
                    .ok_or("INVALID_PREPARED_MESSAGE")?,
                size: 256,
            }),
        ),
        Token::new("walletName", TokenValue::String(m.wallet_name.clone())),
    ];
    if tokens != expected {
        return Err("INVALID_PREPARED_MESSAGE".into());
    }
    let (header, _, _) = Function::decode_header(&f.abi_version, body.clone(), &f.header, false)
        .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    let key_bytes = <[u8; 32]>::try_from(
        // Historical receipts verify their actual signer after a key rotation.
        // Live send still requires the current configured registrar above.
        hex::decode(&m.registrar_public_key)
            .map_err(|_| "INVALID_PREPARED_MESSAGE")?
            .as_slice(),
    )
    .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    if !header
        .iter()
        .any(|t| t.name == "pubkey" && t.value == TokenValue::PublicKey(Some(key_bytes)))
        || !header
            .iter()
            .any(|t| t.name == "expire" && t.value == TokenValue::Expire(m.expires_at))
    {
        return Err("INVALID_PREPARED_MESSAGE".into());
    }
    let (signature, hash) = Function::get_signature_data(
        &f.abi_version,
        body,
        Some(c.market.parse().map_err(|_| "INVALID_PREPARED_MESSAGE")?),
    )
    .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    let signature =
        ed25519_dalek::Signature::from_slice(&signature).map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    ed25519_dalek::VerifyingKey::from_bytes(&key_bytes)
        .map_err(|_| "INVALID_PREPARED_MESSAGE")?
        .verify_strict(&hash, &signature)
        .map_err(|_| "INVALID_PREPARED_MESSAGE")?;
    Ok(blockchain::PreparedExternalMessage {
        body_hash: String::new(),
        message_id: m.message_id.clone(),
        expires_at: m.expires_at,
        body: m.body.clone(),
        dapp_id: c.dapp.clone(),
        account_id: c.market[2..].into(),
    })
}
async fn execute(input: Input, c: Config) -> Result<Value, String> {
    check(&c.public)?;
    if input.action == "receipt" {
        if input.public_key.is_some() || input.wallet_name.is_some() || input.address.is_some() {
            return Err("INVALID_REQUEST".into());
        }
        let m = input.message.ok_or("INVALID_REQUEST")?;
        verify_message_at(&c.public, &m, None)?;
        return receipt::check(&c.public, &m).await;
    }
    if input.action == "send" {
        if !c.enabled {
            return Err("REGISTRATION_DISABLED".into());
        }
        if input.public_key.is_some() || input.wallet_name.is_some() || input.address.is_some() {
            return Err("INVALID_REQUEST".into());
        }
        let m = input.message.ok_or("INVALID_REQUEST")?;
        let prepared = verify_message(&c.public, &m)?;
        configured(&c.public).await?;
        return blockchain::send_prepared_message(&prepared)
            .await
            .map(|_| json!({"accepted":true}));
    }
    if input.message.is_some() {
        return Err("INVALID_REQUEST".into());
    }
    let key = input.public_key.ok_or("INVALID_REQUEST")?;
    let name = input.wallet_name.ok_or("INVALID_REQUEST")?;
    let address = identity(&key, &name, input.address.as_deref())?;
    match input.action.as_str() {
        "derive" => {
            if input.address.is_some() {
                return Err("INVALID_REQUEST".into());
            }
            Ok(json!({"address":address,"codeHash":c.public.wallet_code_hash}))
        }
        "inspect" => inspect(&c.public, &key, &name, &address).await,
        "prepare" => {
            if !c.enabled {
                return Err("REGISTRATION_DISABLED".into());
            }
            configured(&c.public).await?;
            // No repair path is exposed. A pre-existing name with an inactive account
            // is held for manual review rather than funded again automatically.
            match market::resolve_wallet_name(&name).await {
                Err(e) if e == "WALLET_NAME_NOT_REGISTERED" => {}
                Ok(_) => return Err("NAME_CONFLICT".into()),
                Err(e) => return Err(e),
            }
            let secret = key_file(&c.key_file, &c.public.registrar_public_key)?;
            let tokens = vec![
                Token::new(
                    "ownerPubkey",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::parse_bytes(key.as_bytes(), 16)
                            .ok_or("INVALID_REQUEST")?,
                        size: 256,
                    }),
                ),
                Token::new("walletName", TokenValue::String(name.clone())),
            ];
            // Срок 40 секунд (20.11.2026): пользователь получает итог «создан / не создался»
            // не позже чем через минуту; после срока сеть сообщение уже не примет.
            let message = blockchain::prepare_external_message_with_ttl(
                &c.public.market,
                ABI,
                "activateNamedWallet",
                &tokens,
                &secret,
                &c.public.registrar_public_key,
                &c.public.dapp,
                ACTIVATION_MESSAGE_TTL_SECS,
            )?;
            let m = SignedMessage {
                message_id: message.message_id,
                body: message.body,
                expires_at: message.expires_at,
                market: c.public.market.clone(),
                dapp: c.public.dapp.clone(),
                address,
                public_key: key,
                wallet_name: name,
                registrar_public_key: c.public.registrar_public_key.clone(),
            };
            verify_message(&c.public, &m)?;
            serde_json::to_value(m).map_err(|_| "INVALID_PREPARED_MESSAGE".into())
        }
        _ => Err("INVALID_REQUEST".into()),
    }
}
#[tokio::main(flavor = "current_thread")]
async fn main() {
    if std::env::args().skip(1).collect::<Vec<_>>() == ["--check-config"] {
        let result = async {
            let path = std::env::var("WALLET_REGISTRAR_CONFIG").map_err(|_| "CONFIG_REQUIRED")?;
            let c: Config=serde_json::from_slice(&fs::read(path).map_err(|_| "INVALID_CONFIG")?).map_err(|_| "INVALID_CONFIG")?;
            check(&c.public)?;
            configured(&c.public).await?;
            let _key=key_file(&c.key_file,&c.public.registrar_public_key)?;
            Ok::<(),String>(())
        }.await;
        if result.is_err(){eprintln!("REGISTRAR_CONFIG_CHECK_FAILED");std::process::exit(1);}
        println!("{{\"ok\":true,\"existingKeyMatches\":true,\"liveContextMatches\":true}}");
        return;
    }
    if std::env::args().skip(1).collect::<Vec<_>>() == ["--readiness"] {
        let result = async {
            let hash=market::get_pn_onchain_code_hash(blockchain::PM_ADDRESS).await?;
            let mut decode:Value=serde_json::from_str(ABI).map_err(|_| "ABI")?;decode["version"]=json!("2.1");
            let registrar=match market::run_abi_getter_generic(blockchain::PM_ADDRESS,ABI,&decode.to_string(),"getWalletRegistrar",&[]).await {
                Ok(tokens) => json!({"available":true,"publicKey":format!("{:064x}",uint(&tokens,"registrarPubkey")?),"walletCodeHash":format!("{:064x}",uint(&tokens,"walletCodeHash")?),"dailyLimit":uint(&tokens,"dailyLimit")?.to_string(),"initialBalance":uint(&tokens,"initialBalance")?.to_string()}),
                Err(_) => json!({"available":false})
            };
            Ok::<Value,String>(json!({"market":blockchain::PM_ADDRESS,"dapp":blockchain::DAPP_ID,"marketCodeHash":hash,"walletCodeHash":blockchain::pn_creation_code_hash()?,"registrar":registrar}))
        }.await;
        match result {Ok(value)=>println!("{value}"),Err(_)=>{eprintln!("REGISTRAR_READINESS_UNAVAILABLE");std::process::exit(1);}}
        return;
    }
    let result = async {
        let path = std::env::var("WALLET_REGISTRAR_CONFIG").map_err(|_| "CONFIG_REQUIRED")?;
        let config: Config = serde_json::from_slice(&fs::read(path).map_err(|_| "INVALID_CONFIG")?)
            .map_err(|_| "INVALID_CONFIG")?;
        let mut bytes = Vec::new();
        std::io::stdin()
            .take(524289)
            .read_to_end(&mut bytes)
            .map_err(|_| "INVALID_REQUEST")?;
        if bytes.len() > 524288 {
            return Err("INVALID_REQUEST".into());
        }
        let input = serde_json::from_slice(&bytes).map_err(|_| "INVALID_REQUEST")?;
        execute(input, config).await
    }
    .await;
    let value = match result {
        Ok(v) => v,
        Err(e) => {
            json!({"error":match e.as_str(){"CODE_MISMATCH"|"NAME_CONFLICT"|"WALLET_ACTIVATION_IDENTITY"|"INVALID_PREPARED_MESSAGE"|"REGISTRATION_DISABLED"=>e.as_str(),_=>"CHAIN_UNAVAILABLE"}})
        }
    };
    println!("{value}");
}

#[cfg(test)]
mod tests {
    use super::*;
    pub(super) fn public() -> PublicConfig {
        let key = SigningKey::from_bytes(&[1; 32]);
        PublicConfig {
            origin: "https://registrar.example.test".into(),
            market: blockchain::PM_ADDRESS.into(),
            dapp: blockchain::DAPP_ID.into(),
            market_code_hash: "b".repeat(64),
            wallet_code_hash: blockchain::pn_creation_code_hash().unwrap(),
            registrar_public_key: hex::encode(key.verifying_key().as_bytes()),
            daily_limit: 20,
            challenge_seconds: 120,
            max_records: 1000,
        }
    }
    pub(super) fn prepared(c: &PublicConfig, function: &str) -> SignedMessage {
        let owner = hex::encode(SigningKey::from_bytes(&[2; 32]).verifying_key().as_bytes());
        let name = "Alice_1";
        let inputs = if function == "activateNamedWallet" {
            vec![
                Token::new(
                    "ownerPubkey",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::parse_bytes(owner.as_bytes(), 16).unwrap(),
                        size: 256,
                    }),
                ),
                Token::new("walletName", TokenValue::String(name.into())),
            ]
        } else {
            vec![]
        };
        let m = blockchain::prepare_external_message(
            &c.market,
            ABI,
            function,
            &inputs,
            &hex::encode([1; 32]),
            &c.registrar_public_key,
            &c.dapp,
        )
        .unwrap();
        SignedMessage {
            message_id: m.message_id,
            body: m.body,
            expires_at: m.expires_at,
            market: c.market.clone(),
            dapp: c.dapp.clone(),
            address: identity(&owner, name, None).unwrap(),
            public_key: owner,
            wallet_name: name.into(),
            registrar_public_key: c.registrar_public_key.clone(),
        }
    }
    #[test]
    fn registrar_only_accepts_the_exact_signed_activation_boc() {
        let c = public();
        check(&c).unwrap();
        let m = prepared(&c, "activateNamedWallet");
        verify_message(&c, &m).unwrap();
        let original = serde_json::to_value(&m).unwrap();
        for (field, value) in [
            ("messageId", json!("f".repeat(64))),
            ("body", json!("bad")),
            ("expiresAt", json!(1)),
            ("market", json!(format!("0:{}", "f".repeat(64)))),
            ("dapp", json!("f".repeat(64))),
            ("registrarPublicKey", json!("f".repeat(64))),
            ("walletName", json!("Alice_2")),
            ("address", json!(format!("0:{}", "f".repeat(64)))),
        ] {
            let mut v = original.clone();
            v[field] = value;
            assert!(
                verify_message(&c, &serde_json::from_value(v).unwrap()).is_err(),
                "{field}"
            );
        }
        let other = prepared(&c, "getWalletRegistrar");
        assert!(
            verify_message(&c, &other).is_err(),
            "even another signed method is forbidden"
        );
    }
    #[test]
    fn registrar_rejects_wrong_signer_even_with_valid_recomputed_boc_hash() {
        let mut c = public();
        c.registrar_public_key =
            hex::encode(SigningKey::from_bytes(&[3; 32]).verifying_key().as_bytes());
        let original = public();
        let mut m = prepared(&original, "activateNamedWallet");
        m.registrar_public_key = c.registrar_public_key.clone();
        assert!(verify_message(&c, &m).is_err());
    }
    #[test]
    fn registrar_offline_derivation_rejects_weak_keys_foreign_address_and_unapproved_code() {
        assert!(identity(&format!("01{}", "00".repeat(31)), "Alice_1", None).is_err());
        assert!(identity(&"ff".repeat(32), "Alice_1", None).is_err());
        let key = hex::encode(SigningKey::from_bytes(&[1; 32]).verifying_key().as_bytes());
        assert!(identity(&key, "Alice_1", Some(&format!("0:{}", "a".repeat(64)))).is_err());
        let mut c = public();
        c.wallet_code_hash = "f".repeat(64);
        assert!(check(&c).is_err());
    }
    #[test]
    fn registrar_key_rotation_preserves_archived_proof_without_authorizing_old_live_send() {
        let old = public();
        let original = prepared(&old, "activateNamedWallet");
        let mut next = public();
        next.registrar_public_key =
            hex::encode(SigningKey::from_bytes(&[3; 32]).verifying_key().as_bytes());
        assert!(verify_message(&next, &original).is_err());
        verify_message_at(&next, &original, None).unwrap();
        let mut tampered: SignedMessage =
            serde_json::from_value(serde_json::to_value(&original).unwrap()).unwrap();
        tampered.registrar_public_key = next.registrar_public_key.clone();
        assert!(verify_message_at(&next, &tampered, None).is_err());
    }
    #[test]
    #[cfg(unix)]
    fn existing_service_key_allows_readonly_group_but_refuses_public_or_writable_files() {
        use std::os::unix::fs::{PermissionsExt,symlink};
        let dir=std::env::temp_dir().join(format!("astra-registrar-key-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir(&dir).unwrap();let file=dir.join("existing.hex");
        fs::write(&file,hex::encode([2u8;32])).unwrap();
        let public=hex::encode(SigningKey::from_bytes(&[2;32]).verifying_key().as_bytes());
        for mode in [0o600,0o640]{fs::set_permissions(&file,fs::Permissions::from_mode(mode)).unwrap();assert!(key_file(file.to_str().unwrap(),&public).is_ok());}
        for mode in [0o644,0o660,0o650,0o604]{fs::set_permissions(&file,fs::Permissions::from_mode(mode)).unwrap();assert!(key_file(file.to_str().unwrap(),&public).is_err());}
        fs::set_permissions(&file,fs::Permissions::from_mode(0o640)).unwrap();assert!(key_file(file.to_str().unwrap(),&"a".repeat(64)).is_err());
        let link=dir.join("alias.hex");symlink(&file,&link).unwrap();assert!(key_file(link.to_str().unwrap(),&public).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

}
