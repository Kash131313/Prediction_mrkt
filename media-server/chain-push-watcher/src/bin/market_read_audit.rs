//! Read-only mainnet audit using the application's actual balance/history code.
//! No signing key, wallet mutation, or transaction submission is accepted.
//! transfer-recheck updates only the supplied COPY of an operation journal.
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

pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    Err("Read-only audit uses the official node directly".into())
}
pub(crate) fn resolve_url(base: &str, raw: &str) -> Result<String, String> {
    reqwest::Url::parse(base).and_then(|url| url.join(raw))
        .map(|url| url.to_string()).map_err(|error| error.to_string())
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let wallet = args.get(1).ok_or("Usage: market_read_audit balances|history|quote WALLET [COUNT|TOKEN], or exchange-preview WALLET PUBLIC FROM TO AMOUNT")?;
    let result = match args.first().map(String::as_str) {
        Some("balances") if args.len() == 2 => serde_json::to_value(blockchain::get_account_balances(wallet).await?)?,
        Some("history") if args.len() == 3 => {
            let count: u32 = args[2].parse()?;
            if !(1..=100).contains(&count) { return Err("History count must be 1..100".into()); }
            serde_json::to_value(blockchain::get_account_transactions(wallet, count, true).await?)?
        }
        Some("transfer-recheck") if args.len() == 3 => {
            let journal=market::MarketJournal::default();
            journal.init(std::path::Path::new(&args[2]))?;
            serde_json::to_value(blockchain::wallet_transfer::recheck(&journal,wallet).await?)?
        }
        Some("exchange-preview") if args.len() == 6 => serde_json::to_value(market::exchange_user::preview(wallet, &args[2], None, &args[3], &args[4], &args[5]).await?)?,
        Some("quote") if args.len() == 3 => serde_json::to_value(market::get_creation_quote(wallet, args[2].parse()?, false, false).await?)?,
        _ => return Err("Usage: market_read_audit balances|history|quote WALLET [COUNT|TOKEN], transfer-recheck WALLET JOURNAL_COPY_DIR, or exchange-preview WALLET PUBLIC FROM TO AMOUNT".into()),
    };
    println!("{}", serde_json::to_string_pretty(&result)?);
    Ok(())
}
