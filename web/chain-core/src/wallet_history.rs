//! app reconstruction of transfer rows from permanent transaction proofs.
use super::*;use tvm_block::{CurrencyCollection,Transaction,TransactionDescr};
use crate::blockchain::{DAPP_ID,PM_ADDRESS,ecc_balances_nano,b64_decode,b64_encode,extract_account_id,to_legacy_address};
mod wallet_transfer{pub use crate::blockchain::wallet_transfer::hash;include!("generated/wallet-history-address.rs");}
type Result<T,E=String>=std::result::Result<T,E>;
const READ:&str="WALLET_HISTORY_READ";
include!("generated/wallet-history.rs");
pub fn archive(v:&Value)->Result<Value>{let wallet=field(v,"wallet")?;let proofs=v["proofs"].as_array().filter(|p|p.len()<=100).ok_or(READ)?;serde_json::to_value(archived_records(wallet,proofs)?).map_err(fail)}
#[cfg(test)]mod tests{use super::*;
 #[test]fn original_watcher_credit_is_verified_and_substituted_transaction_is_rejected(){let proof:Value=serde_json::from_str(include_str!("../../../tests/fixtures/georgy-watcher-credit.json")).unwrap();let wallet=proof["account_addr"].as_str().unwrap().to_owned();let rows=archived_records(&wallet,&[proof.clone()]).unwrap();assert!(!rows.is_empty());assert!(rows.iter().all(|r|r.history_verified));let mut changed=proof;changed["id"]=json!("f".repeat(64));assert!(archived_records(&wallet,&[changed]).is_err());}
}
