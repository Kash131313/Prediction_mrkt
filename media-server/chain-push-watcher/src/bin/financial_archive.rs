//! Offline financial proof decoder; never accepts keys or submits operations.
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
#[path = "../app/financial_archive.rs"]
mod financial_archive;
fn main(){
 let mut bytes=Vec::new();let result=(||->Result<financial_archive::Decoded,String>{
  std::io::stdin().take(32*1024*1024+1).read_to_end(&mut bytes).map_err(|_|"ARCHIVE_PROOF")?;
  if bytes.len()>32*1024*1024{return Err("ARCHIVE_PROOF".into());}
  let v:serde_json::Value=serde_json::from_slice(&bytes).map_err(|_|"ARCHIVE_PROOF")?;
  let decode=if v["publicOnly"]==true{financial_archive::decode_public}else{financial_archive::decode};
  let mut decoded=decode(v["account"].as_str().ok_or("ARCHIVE_PROOF")?,v["transactions"].as_array().ok_or("ARCHIVE_PROOF")?)?;
  if let Some(boc)=v["accountBoc"].as_str(){financial_archive::enrich(&mut decoded,boc)?;}
  Ok(decoded)
 })();
 match result{Ok(value)=>println!("{}",serde_json::to_string(&value).unwrap()),Err(_)=>{println!("{}",serde_json::json!({"error":"ARCHIVE_PROOF"}));std::process::exit(1);}}
}
