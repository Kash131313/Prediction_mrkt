//! Reviewed user swaps. Exact conditions, shared payment lock, no resubmission.
use super::*;
use crate::blockchain::{self, wallet_transfer as transfer};
use crate::exchange::parse_address;
use crate::exchange::{
    exchange_vault_address as vault, EXCHANGE_ABI_JSON as ABI, EXCHANGE_DECODE_ABI_JSON as DECODE,
};
use num_bigint::BigUint;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Quote {
    pub wallet: String,
    pub from_token: String,
    pub to_token: String,
    pub amount_in_nano: String,
    pub amount_out_nano: String,
    pub rate_num: String,
    pub rate_den: String,
    pub min_amount_nano: String,
    pub max_amount_nano: String,
    pub max_amount_in_nano: String,
    pub available_amount_out_nano: String,
    pub wallet_amount_nano: String,
    pub vmshell_nano: String,
    pub vault_value_nano: String,
    pub reserve_vmshell_nano: String,
    pub expires_at: u64,
}
// Read-only calculation remains available when the entered amount cannot be sent.
// Only `quote: Some` is executable; durable operations keep the existing Quote format.
#[derive(Clone, Debug, Serialize)]
pub struct Preview {
    pub wallet: String,
    pub from_token: String,
    pub to_token: String,
    pub amount_in_nano: String,
    pub amount_out_nano: String,
    pub rate_num: String,
    pub rate_den: String,
    pub min_amount_nano: String,
    pub max_amount_nano: String,
    pub max_amount_in_nano: String,
    pub available_amount_out_nano: String,
    pub wallet_amount_nano: String,
    pub enabled: bool,
    pub paused: bool,
    pub reason: Option<String>,
    pub quote: Option<Quote>,
}
impl Preview {
    fn reason(&self) -> Result<Option<&'static str>, String> {
        let n = units(&self.amount_in_nano)?;
        Ok(if self.paused { Some("EXCHANGE_PAUSED") }
        else if !self.enabled || units(&self.rate_num)? == 0 || units(&self.rate_den)? == 0 { Some("EXCHANGE_DISABLED") }
        else if n == 0 { Some("EXCHANGE_EMPTY") }
        else if n < units(&self.min_amount_nano)? { Some("EXCHANGE_MINIMUM") }
        else if units(&self.max_amount_nano)? > 0 && n > units(&self.max_amount_nano)? { Some("EXCHANGE_LIMIT") }
        else if n > units(&self.max_amount_in_nano)? || units(&self.amount_out_nano)? > units(&self.available_amount_out_nano)? { Some("EXCHANGE_LIQUIDITY") }
        else if units(&self.amount_out_nano)? == 0 { Some("EXCHANGE_TOO_SMALL") }
        else if n > units(&self.wallet_amount_nano)? { Some("EXCHANGE_BALANCE") }
        else { None })
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Pending,
    Delivered,
    Refunded,
    Rejected,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub quote: Quote,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: Outcome,
    pub received_nano: Option<String>,
    pub receipt_id: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
pub struct State {
    pub entries: Vec<Operation>,
    pub blocked: bool,
    pub other_pending: bool,
    pub unidentified: bool,
}
fn units(s: &str) -> Result<u128, String> {
    transfer::units(s).map_err(|_| "EXCHANGE_AMOUNT".into())
}
pub fn intent(
    wallet: &str,
    from: &str,
    to: &str,
    amount: &str,
) -> Result<(String, u32, u32, u128), String> {
    let address = transfer::wallet_address(wallet).map_err(|_| "EXCHANGE_WALLET")?;
    if !matches!(from, "NACKL" | "SHELL" | "USDC")
        || !matches!(to, "NACKL" | "SHELL" | "USDC")
        || from == to
    {
        return Err("EXCHANGE_PAIR".into());
    }
    let n = units(amount)?;
    if n == 0 {
        return Err("EXCHANGE_AMOUNT".into());
    }
    Ok((
        address,
        crate::exchange::token_id(from)?,
        crate::exchange::token_id(to)?,
        n,
    ))
}
pub fn valid_quote(q: &Quote) -> bool {
    let Ok((address, _, _, amount)) =
        intent(&q.wallet, &q.from_token, &q.to_token, &q.amount_in_nano)
    else {
        return false;
    };
    let values = [
        &q.amount_out_nano,
        &q.rate_num,
        &q.rate_den,
        &q.min_amount_nano,
        &q.max_amount_nano,
        &q.max_amount_in_nano,
        &q.available_amount_out_nano,
        &q.wallet_amount_nano,
        &q.vmshell_nano,
        &q.vault_value_nano,
        &q.reserve_vmshell_nano,
    ];
    let Ok(v) = values
        .iter()
        .map(|s| units(s))
        .collect::<Result<Vec<_>, _>>()
    else {
        return false;
    };
    address == q.wallet
        && q.expires_at > 0
        && v[0] > 0
        && v[1] > 0
        && v[2] > 0
        && amount >= v[3]
        && (v[4] == 0 || amount <= v[4])
        && amount <= v[5]
        && v[0] <= v[6]
        && amount <= v[7]
        && v[8] > v[10]
        && v[9] > 0
        && v[10] > v[9]
        && BigUint::from(amount) * BigUint::from(v[1]) / BigUint::from(v[2]) == BigUint::from(v[0])
}
pub fn valid_entry(e: &Operation) -> bool {
    if !valid_quote(&e.quote)
        || ![&e.message_id, &e.body_hash, &e.signer]
            .iter()
            .all(|s| transfer::hash(s))
        || e.signer == "0".repeat(64)
        || e.created_at == 0
        || e.expires_at == 0
    {
        return false;
    }
    match e.outcome {
        Outcome::Pending | Outcome::Rejected => e.received_nano.is_none() && e.receipt_id.is_none(),
        Outcome::Delivered | Outcome::Refunded => {
            e.receipt_id
                .as_ref()
                .is_some_and(|id| transfer::hash(id) && id != &e.message_id)
                && e.received_nano.as_ref().is_some_and(|n| {
                    units(n).is_ok_and(|n| {
                        if e.outcome == Outcome::Refunded {
                            n == units(&e.quote.amount_in_nano).unwrap()
                        } else {
                            n >= units(&e.quote.amount_out_nano).unwrap()
                        }
                    })
                })
        }
    }
}
pub fn compare(reviewed: &Quote, current: &Quote, now: u64) -> Result<(), String> {
    if !valid_quote(reviewed) || !valid_quote(current) {
        return Err("EXCHANGE_READ".into());
    }
    if now >= reviewed.expires_at
        || reviewed.expires_at.saturating_sub(now) > transfer::REVIEW_SECONDS
    {
        return Err("EXCHANGE_EXPIRED".into());
    }
    if reviewed.wallet != current.wallet {
        return Err("EXCHANGE_WALLET".into());
    }
    if reviewed.from_token != current.from_token
        || reviewed.to_token != current.to_token
        || reviewed.amount_in_nano != current.amount_in_nano
        || reviewed.amount_out_nano != current.amount_out_nano
        || reviewed.rate_num != current.rate_num
        || reviewed.rate_den != current.rate_den
        || reviewed.min_amount_nano != current.min_amount_nano
        || reviewed.max_amount_nano != current.max_amount_nano
        || reviewed.vault_value_nano != current.vault_value_nano
        || units(&current.reserve_vmshell_nano)? > units(&reviewed.reserve_vmshell_nano)?
    {
        return Err("EXCHANGE_CHANGED".into());
    }
    Ok(())
}
const SELF_FUNDED_VAULT_CODE: &str = "b2219f122aa62bd58729747829d1fa7e1676301bdc7ea7cd889e69fb98b3eaff";
const VAULT_FORWARD_VALUE: u128 = 30_000_000;
fn subsidized_forward_value(code_hash: &str) -> Result<u128, String> {
    if code_hash != SELF_FUNDED_VAULT_CODE { return Err("EXCHANGE_READ".into()); }
    Ok(VAULT_FORWARD_VALUE)
}

/// Read every displayed direction from one public vault snapshot. These rates
/// never authorize a payment; the reviewed quote is still checked separately.
pub async fn rates() -> Result<Vec<crate::exchange::ExchangePairConfig>,String> {
    let account=fetch_account_boc_mode(vault(),false).await.map_err(|_|"EXCHANGE_READ")?;
    tokio::task::spawn_blocking(move || {
        let mut pairs=Vec::new();
        for from in ["NACKL","SHELL","USDC"] {for to in ["NACKL","SHELL","USDC"] {
            if from==to {continue;}
            let args=[Token::new("fromToken",TokenValue::Uint(AbiUint::new(crate::exchange::token_id(from)? as u128,32))),
                Token::new("toToken",TokenValue::Uint(AbiUint::new(crate::exchange::token_id(to)? as u128,32)))];
            let tokens=run_abi_getter_on_account(&account,vault(),ABI,DECODE,"getPairConfig",&args)?;
            pairs.push(crate::exchange::ExchangePairConfig {from_token:from.into(),to_token:to.into(),enabled:tok_bool(&tokens,"enabled")?,
                rate_num:tok_u128(&tokens,"rateNum")?.to_string(),rate_den:tok_u128(&tokens,"rateDen")?.to_string(),
                min_amount_nano:tok_u128(&tokens,"minAmount")?.to_string(),max_amount_nano:tok_u128(&tokens,"maxAmount")?.to_string()});
        }}
        Ok::<_,String>(pairs)
    }).await.map_err(|_|"EXCHANGE_READ".to_string())?
}

pub async fn preview(
    wallet: &str,
    public: &str,
    name: Option<&str>,
    from: &str,
    to: &str,
    amount: &str,
) -> Result<Preview, String> {
    let (address, from_id, to_id, _) = intent(wallet, from, to, "1")?;
    let n = units(amount)?;
    let (ban, view, account) = tokio::try_join!(
        async { get_market_ban_status(&address).await.map_err(|_| "EXCHANGE_ACCESS") },
        async { blockchain::get_owned_wallet_overview(&address, public, name).await.map_err(|_| "EXCHANGE_READ") },
        async { fetch_account_boc_mode(vault(), false).await.map_err(|_| "EXCHANGE_READ") },
    )?;
    if ban.banned || ban.permanent { return Err("EXCHANGE_BANNED".into()); }
    if view.address != address || view.preview || view.status != "active" {
        return Err("EXCHANGE_WALLET".into());
    }
    let b = view.balances.ok_or("EXCHANGE_READ")?;
    let args = vec![
        Token::new(
            "fromToken",
            TokenValue::Uint(AbiUint::new(from_id as u128, 32)),
        ),
        Token::new("toToken", TokenValue::Uint(AbiUint::new(to_id as u128, 32))),
    ];
    let mut avail_args = args.clone();
    avail_args.push(Token::new(
        "amountIn",
        TokenValue::Uint(AbiUint::new(n, 128)),
    ));
    let (cfg, avail, paused, value) = tokio::task::spawn_blocking(move || -> Result<_, String> {
        let get = |method, input: &[Token]| {
            run_abi_getter_on_account(&account, vault(), ABI, DECODE, method, input)
        };
        let cfg = get("getPairConfig", &args)?;
        let avail = get("getExchangeAvailability", &avail_args)?;
        let paused = tok_bool(&get("paused", &[])?, "paused")?;
        // The deployed vault accepts before validation and pays its own compute.
        // Fund delivery/startup AND bounced ECC refunds on rejection.
        // Offline full-action tests reject 0.001/0.005/0.01, while 0.03
        // preserves refunds across all six token pairs. This is not compute funding.
        // Pin the audited runtime: a future upgrade must be reviewed again.
        let value = if tok_bool(&avail, "canExchange")? {
            subsidized_forward_value(&hex::encode(account.get_code_hash().ok_or("EXCHANGE_READ")?.as_slice()))?
        } else { 0 };
        Ok((cfg, avail, paused, value))
    }).await.map_err(|_| "EXCHANGE_READ")?.map_err(|_| "EXCHANGE_READ")?;
    let get = |tokens: &[Token], key| {
        tok_u128(tokens, key).map(|v| v.to_string()).map_err(|_| "EXCHANGE_READ")
    };
    let num = tok_u128(&cfg, "rateNum").map_err(|_| "EXCHANGE_READ")?;
    let den = tok_u128(&cfg, "rateDen").map_err(|_| "EXCHANGE_READ")?;
    let calculated = if den == 0 { BigUint::from(0u8) } else { BigUint::from(n) * BigUint::from(num) / BigUint::from(den) };
    let out = calculated.to_string();
    units(&out)?;
    let mut result = Preview {
        wallet: address.clone(), from_token: from.into(), to_token: to.into(),
        amount_in_nano: n.to_string(), amount_out_nano: out.clone(),
        rate_num: num.to_string(), rate_den: den.to_string(),
        min_amount_nano: get(&cfg, "minAmount")?, max_amount_nano: get(&cfg, "maxAmount")?,
        max_amount_in_nano: get(&avail, "maxAmountIn")?,
        available_amount_out_nano: get(&avail, "availableAmountOut")?,
        wallet_amount_nano: match from { "NACKL" => b.nackl.clone(), "SHELL" => b.shell.clone(), _ => b.usdc.clone() },
        enabled: tok_bool(&cfg, "enabled").map_err(|_| "EXCHANGE_READ")?, paused,
        reason: None, quote: None,
    };
    result.reason = result.reason()?.map(str::to_string);
    if result.reason.is_some() { return Ok(result); }
    // The executable quote must agree with the contract, not just our displayed estimate.
    if !tok_bool(&avail, "canExchange").map_err(|_| "EXCHANGE_READ")?
        || get(&avail, "amountOut")? != out { return Err("EXCHANGE_READ".into()); }
    let payload = crate::exchange::build_exchange_payload(
        from_id,
        to_id,
        n,
        units(&out)?,
        parse_address(&address)?,
    )?;
    // Getters must succeed. A guessed fallback is never an executable quote.
    let pn_account = fetch_account_boc_mode(&address, false)
        .await
        .map_err(|_| "EXCHANGE_READ")?;
    let fee_address = address.clone();
    let pn_fee = tokio::task::spawn_blocking(move || {
        let tokens = run_abi_getter_on_account(
            &pn_account,
            &fee_address,
            blockchain::PN_ABI_JSON,
            blockchain::PN_ABI_JSON,
            "estimateExecuteGas",
            &[Token::new("payload", TokenValue::Cell(payload))],
        )?;
        tok_u128(&tokens, "value0")
    })
    .await
    .map_err(|_| "EXCHANGE_READ")?
    .map_err(|_| "EXCHANGE_READ")?;
    if value == 0 || pn_fee == 0 {
        return Err("EXCHANGE_READ".into());
    }
    let reserve = value
        .checked_add(pn_fee)
        .and_then(|n| n.checked_add(n / 5 + 1))
        .ok_or("EXCHANGE_READ")?;
    let q = Quote {
        wallet: address,
        from_token: from.into(),
        to_token: to.into(),
        amount_in_nano: n.to_string(),
        amount_out_nano: out,
        rate_num: get(&cfg, "rateNum")?,
        rate_den: get(&cfg, "rateDen")?,
        min_amount_nano: get(&cfg, "minAmount")?,
        max_amount_nano: get(&cfg, "maxAmount")?,
        max_amount_in_nano: get(&avail, "maxAmountIn")?,
        available_amount_out_nano: get(&avail, "availableAmountOut")?,
        wallet_amount_nano: match from {
            "NACKL" => b.nackl,
            "SHELL" => b.shell,
            _ => b.usdc,
        },
        vmshell_nano: b.vmshell,
        vault_value_nano: value.to_string(),
        reserve_vmshell_nano: reserve.to_string(),
        expires_at: transfer::now()? + transfer::REVIEW_SECONDS,
    };
    if units(&q.wallet_amount_nano)? < n {
        return Err("EXCHANGE_BALANCE".into());
    }
    if units(&q.vmshell_nano)? <= reserve {
        result.reason = Some("EXCHANGE_GAS".into());
        return Ok(result);
    }
    if !valid_quote(&q) {
        return Err("EXCHANGE_READ".into());
    }
    result.quote = Some(q);
    Ok(result)
}
pub async fn quote(wallet: &str, public: &str, name: Option<&str>, from: &str, to: &str, amount: &str) -> Result<Quote, String> {
    let p = tokio::time::timeout(std::time::Duration::from_secs(30),preview(wallet, public, name, from, to, amount))
        .await.map_err(|_|"EXCHANGE_READ")??;
    p.quote.ok_or_else(|| p.reason.unwrap_or_else(|| "EXCHANGE_READ".into()))
}
pub fn input(q: &Quote) -> Result<Vec<Token>, String> {
    let (_, from, to, n) = intent(&q.wallet, &q.from_token, &q.to_token, &q.amount_in_nano)?;
    let payload = crate::exchange::build_exchange_payload(
        from,
        to,
        n,
        units(&q.amount_out_nano)?,
        parse_address(&q.wallet)?,
    )?;
    let mut cc = std::collections::BTreeMap::new();
    cc.insert(from.to_string(), TokenValue::VarUint(32, BigUint::from(n)));
    Ok(vec![
        Token::new("dest", TokenValue::Address(parse_address(vault())?)),
        Token::new(
            "value",
            TokenValue::Uint(AbiUint::new(units(&q.vault_value_nano)?, 128)),
        ),
        Token::new("payload", TokenValue::Cell(payload)),
        Token::new("bounce", TokenValue::Bool(true)),
        Token::new(
            "cc",
            TokenValue::Map(
                tvm_abi::ParamType::Uint(32),
                tvm_abi::ParamType::VarUint(32),
                cc,
            ),
        ),
    ])
}
pub fn build(
    q: &Quote,
    public: &str,
    secret: &str,
) -> Result<(Operation, blockchain::PreparedExternalMessage), String> {
    if !valid_quote(q) {
        return Err("EXCHANGE_READ".into());
    }
    transfer::check_key(secret, public).map_err(|_| "EXCHANGE_WALLET")?;
    let p = blockchain::prepare_external_message_with_ttl(
        &q.wallet,
        blockchain::PN_ABI_JSON,
        "execute",
        &input(q)?,
        secret,
        public,
        blockchain::DAPP_ID,
        30,
    )
    .map_err(|_| "EXCHANGE_READ")?;
    let e = Operation {
        message_id: p.message_id.clone(),
        body_hash: p.body_hash.clone(),
        signer: public.to_lowercase(),
        quote: q.clone(),
        expires_at: p.expires_at,
        created_at: transfer::now()?,
        outcome: Outcome::Pending,
        received_nano: None,
        receipt_id: None,
    };
    if !valid_entry(&e) {
        return Err("EXCHANGE_JOURNAL".into());
    }
    Ok((e, p))
}
pub async fn record<F>(
    journal: &MarketJournal,
    entry: Operation,
    send: F,
) -> Result<Operation, String>
where
    F: std::future::Future<Output = Result<String, String>>,
{
    journal.reserve_exchange(entry.clone())?;
    let _ = tokio::time::timeout(std::time::Duration::from_secs(30),send).await; // Keep the intent until proof.
    Ok(entry)
}
pub async fn recheck(journal: &MarketJournal, wallet: &str) -> Result<State, String> {
    let state = journal.exchange_state(wallet)?;
    for e in state
        .entries
        .iter()
        .filter(|e| e.outcome == Outcome::Pending)
    {
        if let Some(update) = crate::blockchain::exchange_receipt::check(e).await {
            journal.update_exchange(update)?;
        }
    }
    journal.exchange_state(wallet)
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    #[test]
    fn self_funded_vault_never_requests_its_full_compute_cost_from_user() {
        assert_eq!(subsidized_forward_value(SELF_FUNDED_VAULT_CODE).unwrap(), 30_000_000);
        assert!(subsidized_forward_value(&"0".repeat(64)).is_err());
        let mut q = fixture("NACKL", "USDC");
        q.vault_value_nano = VAULT_FORWARD_VALUE.to_string();
        let input = input(&q).unwrap();
        assert_eq!(tok_u128(&input, "value").unwrap(), 30_000_000);
        assert!(matches!(&input.iter().find(|t| t.name == "cc").unwrap().value, TokenValue::Map(_,_,cc) if cc.len() == 1 && cc.contains_key("1")));
    }
    pub(crate) const WALLET: &str =
        "0:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    pub(crate) fn fixture(from: &str, to: &str) -> Quote {
        let n = 10u128.pow(if from == "USDC" { 6 } else { 9 });
        let out = 10u128.pow(if to == "USDC" { 6 } else { 9 });
        Quote {
            wallet: WALLET.into(),
            from_token: from.into(),
            to_token: to.into(),
            amount_in_nano: n.to_string(),
            amount_out_nano: out.to_string(),
            rate_num: out.to_string(),
            rate_den: n.to_string(),
            min_amount_nano: "1".into(),
            max_amount_nano: "0".into(),
            max_amount_in_nano: u128::MAX.to_string(),
            available_amount_out_nano: u128::MAX.to_string(),
            wallet_amount_nano: u128::MAX.to_string(),
            vmshell_nano: "1000".into(),
            vault_value_nano: "10".into(),
            reserve_vmshell_nano: "100".into(),
            expires_at: transfer::now().unwrap() + 120,
        }
    }
    pub(crate) fn operation(
        from: &str,
        to: &str,
    ) -> (Operation, blockchain::PreparedExternalMessage) {
        let secret = hex::encode([1u8; 32]);
        let public = hex::encode(
            ed25519_dalek::SigningKey::from_bytes(&[1u8; 32])
                .verifying_key()
                .as_bytes(),
        );
        build(&fixture(from, to), &public, &secret).unwrap()
    }
    struct Dir(std::path::PathBuf);
    impl Dir {
        fn new() -> Self {
            static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let p = std::env::temp_dir().join(format!(
                "astra-swap-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
    #[test]
    fn six_pairs_exact_decimals_and_tampered_review_boundaries() {
        for from in ["NACKL", "SHELL", "USDC"] {
            for to in ["NACKL", "SHELL", "USDC"] {
                if from == to {
                    continue;
                }
                let q = fixture(from, to);
                assert!(valid_quote(&q));
                assert!(compare(&q, &q, transfer::now().unwrap()).is_ok());
                for variant in 0..13 {
                    let mut bad = q.clone();
                    match variant {
                        0 => bad.amount_in_nano = "01".into(),
                        1 => bad.amount_out_nano = "0".into(),
                        2 => bad.rate_den = "0".into(),
                        3 => bad.min_amount_nano = u128::MAX.to_string(),
                        4 => bad.max_amount_nano = "1".into(),
                        5 => bad.max_amount_in_nano = "0".into(),
                        6 => bad.available_amount_out_nano = "0".into(),
                        7 => bad.wallet_amount_nano = "0".into(),
                        8 => bad.vmshell_nano = bad.reserve_vmshell_nano.clone(),
                        9 => bad.vault_value_nano = "0".into(),
                        10 => bad.reserve_vmshell_nano = "10".into(),
                        11 => bad.to_token = from.into(),
                        _ => bad.rate_num = u128::MAX.to_string(),
                    }
                    assert!(!valid_quote(&bad), "{from}/{to}/{variant}");
                }
            }
        }
        for amount in [
            "0",
            "01",
            "+1",
            "-1",
            "1e9",
            "1.0",
            "340282366920938463463374607431768211456",
        ] {
            assert!(intent(WALLET, "USDC", "SHELL", amount).is_err());
        }
        assert!(intent(WALLET, "VMSHELL", "SHELL", "1").is_err());
        let mut q = fixture("SHELL", "NACKL");
        q.amount_in_nano = u128::MAX.to_string();
        q.amount_out_nano = u128::MAX.to_string();
        q.rate_num = u128::MAX.to_string();
        q.rate_den = u128::MAX.to_string();
        assert!(valid_quote(&q));
    }
    #[test]
    fn changed_economics_expiry_and_wallet_cannot_be_silently_accepted() {
        let q = fixture("USDC", "NACKL");
        assert!(compare(&q, &q, q.expires_at).is_err());
        assert!(compare(&q, &q, q.expires_at - 121).is_err());
        for variant in 0..5 {
            let mut current = q.clone();
            match variant {
                0 => {
                    current.rate_num = "2000000000".into();
                    current.amount_out_nano = "2000000000".into();
                }
                1 => current.min_amount_nano = "2".into(),
                2 => current.max_amount_nano = u128::MAX.to_string(),
                3 => current.vault_value_nano = "11".into(),
                _ => current.reserve_vmshell_nano = "101".into(),
            };
            assert!(valid_quote(&current));
            assert!(compare(&q, &current, q.expires_at - 1).is_err());
        }
        let mut current = q.clone();
        current.wallet = format!("0:{}", "b".repeat(64));
        assert!(compare(&q, &current, q.expires_at - 1).is_err());
        current = q.clone();
        current.wallet_amount_nano = q.amount_in_nano.clone();
        current.available_amount_out_nano = q.amount_out_nano.clone();
        assert!(compare(&q, &current, q.expires_at - 1).is_ok());
    }
    #[tokio::test]
    async fn lost_response_is_persisted_before_send_and_blocks_other_payments_after_restart() {
        let dir = Dir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        let (e, _) = operation("USDC", "NACKL");
        let guard = j.begin_transfer(WALLET).unwrap();
        let result = record(&j, e.clone(), async {
            assert!(j.exchange_state(WALLET).unwrap().blocked);
            assert_eq!(j.exchange_state(WALLET).unwrap().entries, vec![e.clone()]);
            Err("lost reply".into())
        })
        .await
        .unwrap();
        assert_eq!(result.outcome, Outcome::Pending);
        drop(guard);
        let restart = MarketJournal::default();
        restart.init(&dir.0).unwrap();
        assert!(restart.exchange_state(WALLET).unwrap().blocked);
        assert!(restart.ensure_clear(WALLET).is_err());
        assert!(restart.begin_transfer(WALLET).is_err());
        assert!(restart.transfer_state(WALLET).unwrap().blocked);
        let raw = std::fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();
        assert!(raw.contains("\"version\":27"));
        for secret in ["password", "seed", "secret", "body_boc"] {
            assert!(!raw.contains(secret));
        }
    }
    #[tokio::test]
    async fn disk_error_does_not_poll_sender_and_unknown_quarantine_survives_restart() {
        let dir = Dir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        let path = dir.0.join("market_creations.v1.json");
        let old = std::fs::read(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        let (e, _) = operation("NACKL", "SHELL");
        assert!(record(&j, e, async {
            panic!("no send on disk failure");
        })
        .await
        .is_err());
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, old).unwrap();
        j.quarantine_exchange(WALLET).unwrap();
        let restart = MarketJournal::default();
        restart.init(&dir.0).unwrap();
        assert!(restart.exchange_state(WALLET).unwrap().unidentified);
        assert!(restart.begin_transfer(WALLET).is_err());
    }
    #[test]
    fn migrations_preserve_old_records_and_never_discard_damaged_file() {
        for version in 1..=24 {
            let dir = Dir::new();
            let path = dir.0.join("market_creations.v1.json");
            std::fs::write(
                &path,
                serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap(),
            )
            .unwrap();
            let j = MarketJournal::default();
            j.init(&dir.0).unwrap();
            j.reserve_exchange(operation("USDC", "SHELL").0).unwrap();
            let restart = MarketJournal::default();
            restart.init(&dir.0).unwrap();
            assert!(restart.exchange_state(WALLET).unwrap().blocked);
        }
        for variant in 0..5 {
            let dir = Dir::new();
            let path = dir.0.join("market_creations.v1.json");
            let (mut e, _) = operation("USDC", "NACKL");
            match variant {
                0 => e.quote.rate_den = "0".into(),
                1 => e.outcome = Outcome::Delivered,
                2 => e.signer = "bad".into(),
                3 => e.quote.amount_in_nano = "01".into(),
                _ => e.receipt_id = Some("b".repeat(64)),
            };
            let data = serde_json::to_vec(
                &serde_json::json!({"version":25,"entries":[],"exchange_entries":[e]}),
            )
            .unwrap();
            std::fs::write(&path, &data).unwrap();
            assert!(MarketJournal::default().init(&dir.0).is_err());
            assert_eq!(std::fs::read(&path).unwrap(), data);
        }
    }
    #[test]
    fn terminal_proof_releases_lock_and_cannot_change_review_or_regress() {
        for outcome in [Outcome::Delivered, Outcome::Refunded, Outcome::Rejected] {
            let dir = Dir::new();
            let j = MarketJournal::default();
            j.init(&dir.0).unwrap();
            let (mut e, _) = operation("USDC", "NACKL");
            j.reserve_exchange(e.clone()).unwrap();
            let pending = e.clone();
            e.outcome = outcome.clone();
            if outcome != Outcome::Rejected {
                e.received_nano = Some(if outcome == Outcome::Refunded {
                    e.quote.amount_in_nano.clone()
                } else {
                    e.quote.amount_out_nano.clone()
                });
                e.receipt_id = Some("b".repeat(64));
            }
            j.update_exchange(e.clone()).unwrap();
            assert!(!j.exchange_state(WALLET).unwrap().blocked);
            assert!(j.update_exchange(pending).is_err());
            e.quote.rate_num = "1".into();
            assert!(j.update_exchange(e).is_err());
        }
    }
}
