//! Bounded, explicitly allowlisted Test13/Jon/Georgy runtime upgrade. No user-token transfers; durable native journal.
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
use tvm_block::{Account, Deserializable, Serializable};
use tvm_types::{read_single_root_boc, SliceData};
use zeroize::{Zeroize, ZeroizeOnDrop};
static SELECTED_WALLET: std::sync::OnceLock<String> = std::sync::OnceLock::new();
fn wallet()->&'static str { SELECTED_WALLET.get().map(String::as_str).unwrap_or("") }
const ALLOWED_WALLETS:[&str;3]=[
 "0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77",
 "0:07b4a18b45654ff40f57caec127b4672aed218418944589bcb3edd43ef015b00",
 "0:0124de720c3e299f54698e2fbdc0d80465ab7958272dd36f3846e81499753b1c",
];

pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    Err("Wallet upgrade uses the official node directly".into())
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
    let query = format!("{{ blockchain {{ account(account_id:\"{}\",dapp_id:\"{}\") {{ info {{ boc }} }} }} }}", &wallet()[2..], blockchain::DAPP_ID);
    let response = blockchain::graphql_query(blockchain::MAINNET_URL, &query).await?;
    let boc = response["data"]["blockchain"]["account"]["info"]["boc"].as_str().ok_or("Missing live wallet")?;
    let account = Account::construct_from_cell(read_single_root_boc(&STANDARD.decode(boc)?)?)?;
    let abi = tvm_abi::Contract::load(blockchain::PN_ABI_JSON.as_bytes())?;
    let fields = abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("No wallet data")?)?, false)?;
    let data: serde_json::Value = serde_json::from_str(&tvm_abi::token::Detokenizer::detokenize(&fields)?)?;
    let owner = data["_pubkey"].as_str().ok_or("Missing owner key")?.trim_start_matches("0x");
    let owner_static = data["_ownerPubkey"].as_str().ok_or("Missing static owner key")?.trim_start_matches("0x");
    if owner != public || owner_static != public { return Err("Key does not own the selected live wallet".into()); }
    Ok(keys)
}


async fn live_account() -> Result<Account, Box<dyn std::error::Error>> {
 let query=format!("{{ blockchain {{ account(account_id:\"{}\",dapp_id:\"{}\") {{ info {{ boc }} }} }} }}",&wallet()[2..],blockchain::DAPP_ID);
 for endpoint in [blockchain::MAINNET_URL,blockchain::MAINNET_FALLBACK_URL] {
  if let Ok(response)=blockchain::graphql_query(endpoint,&query).await {
   if response.get("errors").is_some(){continue;}
   if let Some(boc)=response["data"]["blockchain"]["account"]["info"]["boc"].as_str(){
    let account=Account::construct_from_cell(read_single_root_boc(&STANDARD.decode(boc)?)?)?;
    if account.get_addr().map(|a|a.to_string()).as_deref()!=Some(wallet()){return Err("Foreign snapshot".into());}
    return Ok(account);
   }
  }
 }
 Err("Fresh wallet snapshot unavailable".into())
}
fn snapshot(account: &Account) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
 let abi=tvm_abi::Contract::load(blockchain::PN_ABI_JSON.as_bytes())?;
 let tokens=abi.decode_storage_fields(SliceData::load_cell(account.get_data().ok_or("No data")?)?,false)?;
 let fields:serde_json::Value=serde_json::from_str(&tvm_abi::token::Detokenizer::detokenize(&tokens)?)?;
 let balance=account.balance().ok_or("No balance")?;
 let mut funds=serde_json::Map::new();for id in [1u32,2,3]{funds.insert(id.to_string(),balance.get_other(id)?.map(|v|v.value().to_string()).unwrap_or("0".into()).into());}
 Ok(serde_json::json!({"fields":fields,"tokens":funds,"currenciesHash":hex::encode(balance.other.serialize()?.repr_hash().as_slice()),"native":balance.grams.as_u128().to_string(),"codeHash":hex::encode(account.get_code_hash().ok_or("No code")?.as_slice())}))
}
#[tokio::main(flavor="current_thread")]
async fn main()->Result<(),Box<dyn std::error::Error>> {
 let mut args:Vec<String>=std::env::args().skip(1).collect();
 if args.len()<4 {return Err("inspect|upgrade|recheck WALLET KEYFILE PRIVATE_JOURNAL_DIR [--send]".into());}
 let selected=args.remove(1);
 if !ALLOWED_WALLETS.contains(&selected.as_str()){return Err("Wallet is not explicitly allowlisted".into());}
 SELECTED_WALLET.set(selected).map_err(|_|"Wallet already selected")?;
 if args.len()<3 || !matches!(args[0].as_str(),"inspect"|"upgrade"|"recheck") || args.len()>4 || args.len()==4&&args[3]!="--send" {return Err("inspect|upgrade|recheck WALLET KEYFILE PRIVATE_JOURNAL_DIR [--send]".into());}
 let signing=keys(&args[1]).await?;
 fs::create_dir_all(&args[2])?;
 if args[0]=="upgrade" && wallet()!=ALLOWED_WALLETS[0] && !Path::new(&args[2]).join("market_creations.v1.json").is_file(){return Err("A fresh copy of the phone operation journal is required".into());}
 let journal=market::MarketJournal::default();journal.init(Path::new(&args[2]))?;
 let target=blockchain::pn_upgrade_code_hash()?;
 let state=blockchain::wallet_upgrade::recheck(&journal,wallet()).await?;
 if args[0]=="recheck" {println!("{}",serde_json::json!({"wallet":wallet(),"state":state}));return Ok(());}
 let before_account=live_account().await?;
 let before=snapshot(&before_account)?;
 println!("{}",serde_json::json!({"wallet":wallet(),"before":before,"target":target,"send":args.len()==4}));
 if args[0]!="upgrade" || args.len()!=4 {return Ok(());}
 if state.blocked || state.other_pending || !state.entries.is_empty(){return Err("Existing operation: recheck; do not sign or send again".into());}
 let credit=market::get_dapp_config_reserve_shell_nano().await?;
 if credit<1_000_000_000{return Err("Shared app credit is insufficient; nothing sent".into());}
 let previous=before["codeHash"].as_str().ok_or("No code hash")?;
 if previous==target {return Err("Already installed; no transaction sent".into());}
 if previous!=blockchain::pn_bundled_code_hash()? {return Err("Unexpected live runtime; no transaction sent".into());}
 if before["native"].as_str().ok_or("No native balance")?.parse::<u128>()?<500_000_000 {return Err("Insufficient proven upgrade buffer".into());}
 fs::create_dir_all(&args[2])?;
 #[cfg(unix)] {use std::os::unix::fs::PermissionsExt;fs::set_permissions(&args[2],fs::Permissions::from_mode(0o700))?;}
 let before_file=Path::new(&args[2]).join("before.json");
 if before_file.exists(){return Err("Existing preflight; inspect previous attempt".into());}
 fs::write(&before_file,serde_json::to_vec_pretty(&before)?)?;
 use tvm_block::Serializable;
 fs::write(Path::new(&args[2]).join("before.boc"),tvm_types::write_boc(&before_account.serialize()?)?)?;
 let(e,p)=blockchain::wallet_upgrade::build(wallet(),&signing.public,&signing.secret,previous)?;
 let id=e.message_id.clone();
 blockchain::wallet_upgrade::record(&journal,e,blockchain::send_prepared_message(&p)).await?;
 for _ in 0..30 {
  tokio::time::sleep(std::time::Duration::from_secs(2)).await;
  let state=blockchain::wallet_upgrade::recheck(&journal,wallet()).await?;
  if let Some(e)=state.entries.iter().find(|e|e.message_id==id&&e.outcome!=blockchain::wallet_upgrade::Outcome::Pending){
   let after=snapshot(&live_account().await?)?;
   fs::write(Path::new(&args[2]).join("after.json"),serde_json::to_vec_pretty(&after)?)?;
   println!("{}",serde_json::json!({"wallet":wallet(),"messageId":id,"outcome":e.outcome,"after":after}));
   if e.outcome!=blockchain::wallet_upgrade::Outcome::Updated {return Err("Upgrade rejected; no automatic retry".into());}
   for key in ["_pubkey","_ownerPubkey","_walletNameHash","predictionMarket","_constructorFlag"] {if before["fields"][key]!=after["fields"][key]{return Err("STATE_PRESERVATION_FAILED".into());}}
   if before["tokens"]!=after["tokens"] || before["currenciesHash"]!=after["currenciesHash"] || after["codeHash"]!=target {return Err("BALANCE_OR_CODE_CHECK_FAILED".into());}
   let number=|v:&serde_json::Value|->Result<u64,Box<dyn std::error::Error>>{let s=v.as_str().ok_or("No version")?;Ok(if let Some(h)=s.strip_prefix("0x"){u64::from_str_radix(h,16)?}else{s.parse()?})};
   if number(&after["fields"]["codeVersion"])?!=number(&before["fields"]["codeVersion"])?+1{return Err("VERSION_CHECK_FAILED".into());}
   println!("state_and_user_tokens_preserved=true");return Ok(());
  }
 }
 Err("Pending result: recheck only; do not send another upgrade".into())
}
