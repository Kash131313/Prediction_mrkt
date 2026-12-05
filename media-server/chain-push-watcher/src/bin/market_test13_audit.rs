//! Bounded live deposit-refund check through the actual app operation journal.
//! Only Test13; one creation per journal; sending requires an explicit --send.
#![allow(dead_code)]
#[path = "../app/blockchain.rs"]
mod blockchain;
#[path = "../app/market.rs"]
mod market;
#[path = "../app/exchange.rs"]
mod exchange;
#[path = "../app/atomic_file.rs"]
mod atomic_file;
#[allow(dead_code)]
#[path = "../app/operation_scope.rs"]
mod operation_scope;

use base64::{engine::general_purpose::STANDARD, Engine};
use ed25519_dalek::SigningKey;
use serde::Deserialize;
use std::{fs, path::Path};
use tvm_block::{Account, Deserializable};
use tvm_types::{read_single_root_boc, SliceData};
use zeroize::{Zeroize, ZeroizeOnDrop};
const WALLET: &str = "0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77";

pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    Err("Test13 audit uses the official node directly".into())
}
pub(crate) fn resolve_url(base: &str, raw: &str) -> Result<String, String> {
    reqwest::Url::parse(base).and_then(|url| url.join(raw))
        .map(|url| url.to_string()).map_err(|error| error.to_string())
}
#[derive(Deserialize, Zeroize, ZeroizeOnDrop)]
struct Keys { public: String, secret: String }
#[derive(Deserialize)]
struct KeyEnvelope { keys: Keys }

async fn keys(path: &str) -> Result<Keys, Box<dyn std::error::Error>> {
    #[cfg(unix)] {
        use std::os::unix::fs::PermissionsExt;
        if fs::metadata(path)?.permissions().mode() & 0o077 != 0 {
            return Err("Key file must be private (0600)".into());
        }
    }
    let raw = zeroize::Zeroizing::new(fs::read(path)?);
    let keys: Keys = serde_json::from_slice(&raw)
        .or_else(|_| serde_json::from_slice::<KeyEnvelope>(&raw).map(|file| file.keys))?;
    let seed = zeroize::Zeroizing::new(hex::decode(&keys.secret)?);
    let seed: &[u8;32] = seed.as_slice().try_into()?;
    let public = hex::encode(SigningKey::from_bytes(seed).verifying_key().to_bytes());
    if public != keys.public.to_lowercase() { return Err("Invalid signing key pair".into()); }
    let query = format!("{{ blockchain {{ account(account_id:\"{}\",dapp_id:\"{}\") {{ info {{ boc }} }} }} }}", &WALLET[2..], blockchain::DAPP_ID);
    let response = blockchain::graphql_query(blockchain::MAINNET_URL, &query).await?;
    let boc = response["data"]["blockchain"]["account"]["info"]["boc"].as_str().ok_or("Missing live wallet")?;
    let account = Account::construct_from_cell(read_single_root_boc(&STANDARD.decode(boc)?)?)?;
    let abi = tvm_abi::Contract::load(blockchain::PN_ABI_JSON.as_bytes())?;
    let fields = abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("No wallet data")?)?, false)?;
    let data: serde_json::Value = serde_json::from_str(&tvm_abi::token::Detokenizer::detokenize(&fields)?)?;
    let owner = data["_pubkey"].as_str().ok_or("Missing owner key")?.trim_start_matches("0x");
    let owner_static = data["_ownerPubkey"].as_str().ok_or("Missing static owner key")?.trim_start_matches("0x");
    if owner != public || owner_static != public { return Err("Key does not own live Test13".into()); }
    Ok(keys)
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let usage = "Usage: market_test13_audit create KEYS JOURNAL_DIR [--send] | cancel EVENT_ID KEYS JOURNAL_DIR [--send] | recheck JOURNAL_DIR";
    match args.first().map(String::as_str) {
        Some("create") if args.len() == 3 || (args.len() == 4 && args[3] == "--send") => {
            let quote = market::get_creation_quote(WALLET,1,false,false).await?;
            let total = quote.deposit_nano.parse::<u128>()?.checked_add(quote.creation_fee_nano.parse()?).ok_or("Cost overflow")?;
            if total > 300_000_000 || quote.creation_fee_nano.parse::<u128>()? > 100_000_000 {
                return Err("Test cost exceeds the reviewed bound".into());
            }
            println!("{}",serde_json::json!({"wallet":WALLET,"quote":quote,"total_nano":total.to_string(),"send":args.len()==4}));
            if args.len() == 3 { return Ok(()); }
            let keys = keys(&args[1]).await?;
            let journal = market::MarketJournal::default();journal.init(Path::new(&args[2]))?;
            if !journal.list(WALLET)?.is_empty() { return Err("Creation already recorded; recheck it instead of sending again".into()); }
            let now = (blockchain::now_millis()/1000) as u32;
            let deadline = now.checked_add(quote.min_duration.max(900)).ok_or("Deadline overflow")?;
            let result = market::create_event(&journal,&keys.public,&keys.secret,WALLET,
                &format!("ASTRA QA recovery {}",now),&["Yes".into(),"No".into()],"other",
                "https://4all.website","Controlled Test13 verification; empty event; creator cancellation; no public betting requested",
                deadline,deadline,false,total,1,&quote).await;
            println!("{}",serde_json::to_string(&journal.list(WALLET)?)?);
            result?;
        }
        Some("cancel") if args.len() == 4 || (args.len() == 5 && args[4] == "--send") => {
            let id: u64 = args[1].parse()?;
            let journal = market::MarketJournal::default();journal.init(Path::new(&args[3]))?;
            let entries = journal.list(WALLET)?;
            if !entries.iter().any(|entry| matches!(entry.outcome,market::MarketOutcome::Created {event_id} if event_id == id)) {
                return Err("Only the event created by this audit journal can be cancelled".into());
            }
            println!("{}",serde_json::json!({"event_id":id,"wallet":WALLET,"send":args.len()==5}));
            if args.len() == 4 { return Ok(()); }
            let keys = keys(&args[2]).await?;
            let result = market::cancel_event(&journal,&keys.public,&keys.secret,WALLET,id,3).await;
            println!("{}",serde_json::to_string(&journal.list(WALLET)?)?);
            println!("{}",serde_json::to_string(&result?)?);
        }
        Some("recheck") if args.len() == 2 => {
            let journal = market::MarketJournal::default();journal.init(Path::new(&args[1]))?;
            println!("{}",serde_json::to_string_pretty(&market::recheck_operations(&journal,WALLET).await?)?);
        }
        Some("recheck-wallet") if args.len() == 3 => {
            let journal = market::MarketJournal::default();journal.init(Path::new(&args[2]))?;
            println!("{}",serde_json::to_string_pretty(&market::recheck_operations(&journal,&args[1]).await?)?);
        }
        Some("recheck-admin") if args.len() == 2 => {
            let journal = market::MarketJournal::default();journal.init(Path::new(&args[1]))?;
            println!("{}",serde_json::to_string_pretty(&market::recheck_admin_config_operations(&journal).await?)?);
        }
        _ => return Err(usage.into()),
    }
    Ok(())
}
