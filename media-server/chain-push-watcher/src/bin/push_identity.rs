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
use serde::Deserialize;
use std::io::Read;
pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    Err("Offline identity adapter".into())
}
pub(crate) fn resolve_url(base: &str, raw: &str) -> Result<String, String> {
    reqwest::Url::parse(base)
        .and_then(|u| u.join(raw))
        .map(|u| u.to_string())
        .map_err(|_| "INVALID_URL".into())
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Input {
    public_key: String,
    wallet_name: String,
    #[serde(default)]
    wallet_address: Option<String>,
}
async fn identity(key: &str, name: &str, address: Option<&str>) -> Result<(String,String), String> {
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
    if let Some(address)=address {
        let code=blockchain::notification_wallet_identity(key,name,address).await?;
        return Ok((address.to_owned(),code));
    }
    let code=blockchain::pn_bundled_code_hash()?;
    Ok((blockchain::compute_note_address_with_code(key,name,&code)?.0,code))
}
#[tokio::main(flavor="current_thread")]
async fn main() {
    let result: Result<serde_json::Value,String> = async {
        let mut bytes = Vec::new();
        std::io::stdin()
            .take(1025)
            .read_to_end(&mut bytes)
            .map_err(|_| "PUSH_IDENTITY")?;
        if bytes.len() > 1024 {
            return Err("PUSH_IDENTITY".into());
        }
        let input: Input = serde_json::from_slice(&bytes).map_err(|_| "PUSH_IDENTITY")?;
        let (address,code_hash)=identity(&input.public_key,&input.wallet_name,input.wallet_address.as_deref()).await?;
        Ok(serde_json::json!({"address":address,"dapp":blockchain::DAPP_ID,"walletCodeHash":code_hash}))
    }.await;
    println!(
        "{}",
        result.unwrap_or_else(|_| serde_json::json!({"error":"PUSH_IDENTITY"}))
    );
}
