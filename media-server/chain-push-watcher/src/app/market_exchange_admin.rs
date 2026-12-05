//! Exchange owner changes: reviewed snapshot, durable reservation and exact receipts.
use super::*;
use crate::blockchain;
use crate::exchange::{EXCHANGE_ABI_JSON as ABI, EXCHANGE_DECODE_ABI_JSON as DECODE};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum ExchangeAdminRequest {
    Rate {
        from: u32,
        to: u32,
        num: String,
        den: String,
    },
    Limits {
        from: u32,
        to: u32,
        min: String,
        max: String,
    },
    Enabled {
        from: u32,
        to: u32,
        enabled: bool,
    },
    Refill {
        threshold: String,
        amount: String,
    },
    Sync {
        token: u32,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ExchangeAdminQuote {
    pub request: ExchangeAdminRequest,
    pub before: Vec<String>,
    pub owner_pubkey: String,
    pub code_hash: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ExchangeAdminOutcome {
    Pending,
    Rejected,
    Applied,
    AppliedAfterChange,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ExchangeAdminOperation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub quote: ExchangeAdminQuote,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: ExchangeAdminOutcome,
}
#[derive(Clone, Debug, Serialize)]
pub struct ExchangeAdminState {
    pub entries: Vec<ExchangeAdminOperation>,
    pub blocked: bool,
    pub unidentified: bool,
}
#[derive(Clone, Debug, Serialize)]
pub struct ExchangeAdminExecution {
    pub message_id: String,
    pub outcome: ExchangeAdminOutcome,
}
pub(super) fn address() -> &'static str {
    crate::exchange::exchange_vault_address()
}
pub(super) fn uint(value: &str) -> Result<u128, String> {
    value
        .parse::<u128>()
        .ok()
        .filter(|v| v.to_string() == value)
        .ok_or_else(|| "EXCHANGE_ADMIN_INVALID".into())
}
fn hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()) && s != "0".repeat(64)
}
fn pair(from: u32, to: u32) -> bool {
    (1..=3).contains(&from) && (1..=3).contains(&to) && from != to
}
fn u(name: &str, value: u128, size: usize) -> Token {
    Token::new(name, TokenValue::Uint(AbiUint::new(value, size)))
}
pub(super) fn input(r: &ExchangeAdminRequest) -> Result<(&'static str, Vec<Token>), String> {
    use ExchangeAdminRequest::*;
    let (method, tokens) = match r {
        Rate { from, to, num, den } if pair(*from, *to) && uint(num)? > 0 && uint(den)? > 0 => (
            "setRate",
            vec![
                u("fromToken", *from as u128, 32),
                u("toToken", *to as u128, 32),
                u("rateNum", uint(num)?, 128),
                u("rateDen", uint(den)?, 128),
            ],
        ),
        Limits { from, to, min, max }
            if pair(*from, *to) && (uint(max)? == 0 || uint(max)? >= uint(min)?) =>
        {
            (
                "setPairLimits",
                vec![
                    u("fromToken", *from as u128, 32),
                    u("toToken", *to as u128, 32),
                    u("minAmount", uint(min)?, 128),
                    u("maxAmount", uint(max)?, 128),
                ],
            )
        }
        Enabled { from, to, enabled } if pair(*from, *to) => (
            "setPairEnabled",
            vec![
                u("fromToken", *from as u128, 32),
                u("toToken", *to as u128, 32),
                Token::new("enabled", TokenValue::Bool(*enabled)),
            ],
        ),
        Refill { threshold, amount }
            if (1..=1_000_000_000_000).contains(&uint(threshold)?)
                && (1..=1_000_000_000_000).contains(&uint(amount)?) =>
        {
            (
                "setVmshellRefill",
                vec![
                    u("threshold", uint(threshold)?, 64),
                    u("amount", uint(amount)?, 64),
                ],
            )
        }
        Sync { token } if (1..=3).contains(token) => (
            "syncExcessLiquidity",
            vec![u("tokenId", *token as u128, 32)],
        ),
        _ => return Err("EXCHANGE_ADMIN_INVALID".into()),
    };
    Ok((method, tokens))
}
pub(super) fn valid_quote(q: &ExchangeAdminQuote) -> bool {
    if input(&q.request).is_err() || !hash(&q.owner_pubkey) || !hash(&q.code_hash) {
        return false;
    }
    let size = match q.request {
        ExchangeAdminRequest::Refill { .. } | ExchangeAdminRequest::Sync { .. } => 2,
        _ => 5,
    };
    if q.before.len() != size || !q.before.iter().all(|v| uint(v).is_ok()) {
        return false;
    }
    let b = &q.before;
    match &q.request {
        ExchangeAdminRequest::Sync { .. } => uint(&b[1]).unwrap() > uint(&b[0]).unwrap(),
        ExchangeAdminRequest::Refill { .. } => b
            .iter()
            .all(|v| (1..=1_000_000_000_000).contains(&uint(v).unwrap())),
        _ => {
            (b[0] == "0" || b[0] == "1")
                && (b[0] == "0" || b[1] != "0" && b[2] != "0")
                && (b[4] == "0" || uint(&b[4]).unwrap() >= uint(&b[3]).unwrap())
        }
    }
}
pub(super) fn valid_entry(e: &ExchangeAdminOperation) -> bool {
    hash(&e.message_id)
        && hash(&e.body_hash)
        && hash(&e.signer)
        && e.signer == e.quote.owner_pubkey
        && e.expires_at > 0
        && e.created_at > 0
        && valid_quote(&e.quote)
}
pub(super) fn before(
    r: &ExchangeAdminRequest,
    actual: u128,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<String>, String> {
    use ExchangeAdminRequest::*;
    Ok(match r {
        Rate { from, to, .. } | Limits { from, to, .. } | Enabled { from, to, .. } => {
            let t = get(
                "getPairConfig",
                &[
                    u("fromToken", *from as u128, 32),
                    u("toToken", *to as u128, 32),
                ],
            )?;
            let values = vec![
                if tok_bool(&t, "enabled")? {
                    "1".into()
                } else {
                    "0".into()
                },
                tok_u128(&t, "rateNum")?.to_string(),
                tok_u128(&t, "rateDen")?.to_string(),
                tok_u128(&t, "minAmount")?.to_string(),
                tok_u128(&t, "maxAmount")?.to_string(),
            ];
            if matches!(r, Enabled { enabled: true, .. }) && (values[1] == "0" || values[2] == "0")
            {
                return Err("EXCHANGE_ADMIN_NO_RATE".into());
            }
            values
        }
        Refill { .. } => vec![
            tok_u128(
                &get("vmshellRefillThreshold", &[])?,
                "vmshellRefillThreshold",
            )?
            .to_string(),
            tok_u128(&get("vmshellRefillAmount", &[])?, "vmshellRefillAmount")?.to_string(),
        ],
        Sync { token } => {
            let tracked = tok_u128(
                &get("getPoolBalance", &[u("tokenId", *token as u128, 32)])?,
                "value0",
            )?;
            if actual <= tracked {
                return Err("EXCHANGE_ADMIN_NO_EXCESS".into());
            }
            vec![tracked.to_string(), actual.to_string()]
        }
    })
}
pub(super) async fn quote(request: &ExchangeAdminRequest) -> Result<ExchangeAdminQuote, String> {
    input(request)?;
    let account = fetch_account_boc_mode(address(), false)
        .await
        .map_err(|_| "EXCHANGE_ADMIN_READ")?;
    let request = request.clone();
    tokio::task::spawn_blocking(move || {
        let code_hash = hex::encode(
            account
                .get_code()
                .ok_or("EXCHANGE_ADMIN_READ")?
                .repr_hash()
                .as_slice(),
        );
        let actual = if let ExchangeAdminRequest::Sync { token } = &request {
            *blockchain::ecc_balances_nano(account.balance().ok_or("EXCHANGE_ADMIN_READ")?)
                .map_err(|_| "EXCHANGE_ADMIN_READ")?
                .get(token)
                .ok_or("EXCHANGE_ADMIN_READ")?
        } else {
            0
        };
        let mut get = |name: &str, input: &[Token]| {
            run_abi_getter_on_account(&account, address(), ABI, DECODE, name, input)
        };
        let t = get("getOwnerPubkey", &[])?;
        let owner_pubkey = format!(
            "{:0>64}",
            match &t
                .iter()
                .find(|t| t.name == "value0")
                .ok_or("EXCHANGE_ADMIN_READ")?
                .value
            {
                TokenValue::Uint(v) => v.number.to_str_radix(16),
                _ => return Err("EXCHANGE_ADMIN_READ".into()),
            }
        );
        let before = before(&request, actual, &mut get)?;
        let q = ExchangeAdminQuote {
            request,
            before,
            owner_pubkey,
            code_hash,
        };
        if !valid_quote(&q) {
            return Err("EXCHANGE_ADMIN_READ".into());
        }
        Ok(q)
    })
    .await
    .map_err(|_| "EXCHANGE_ADMIN_READ".to_string())?
    .map_err(|e: String| {
        if e.starts_with("EXCHANGE_ADMIN_") {
            e
        } else {
            "EXCHANGE_ADMIN_READ".into()
        }
    })
}
pub(super) fn review(
    current: &ExchangeAdminQuote,
    reviewed: &ExchangeAdminQuote,
    signer: &str,
) -> Result<(), String> {
    if current.owner_pubkey != signer {
        return Err("EXCHANGE_ADMIN_OWNER".into());
    }
    if current != reviewed {
        return Err("EXCHANGE_ADMIN_CHANGED".into());
    }
    Ok(())
}
pub(super) async fn execute(
    journal: &MarketJournal,
    key: &str,
    reviewed: &ExchangeAdminQuote,
) -> Result<ExchangeAdminExecution, String> {
    journal
        .ensure_clear(address())
        .map_err(|_| "EXCHANGE_ADMIN_BLOCKED")?;
    let bytes = zeroize::Zeroizing::new(hex::decode(key).map_err(|_| "EXCHANGE_ADMIN_OWNER")?);
    let array = zeroize::Zeroizing::new(
        <[u8; 32]>::try_from(bytes.as_slice()).map_err(|_| "EXCHANGE_ADMIN_OWNER")?,
    );
    let signer = hex::encode(
        ed25519_dalek::SigningKey::from_bytes(&array)
            .verifying_key()
            .to_bytes(),
    );
    let current = quote(&reviewed.request).await?;
    review(&current, reviewed, &signer)?;
    let (method, input) = input(&current.request)?;
    let p =
        blockchain::prepare_external_message(address(), ABI, method, &input, key, &signer, DAPP_ID)
            .map_err(|_| "EXCHANGE_ADMIN_READ")?;
    let entry = ExchangeAdminOperation {
        message_id: p.message_id.clone(),
        body_hash: p.body_hash.clone(),
        signer,
        quote: current,
        expires_at: p.expires_at,
        created_at: now_millis(),
        outcome: ExchangeAdminOutcome::Pending,
    };
    record(
        journal,
        entry.clone(),
        blockchain::send_prepared_message(&p),
        creation_receipt::wait_for_exchange_admin(&entry),
    )
    .await
}
pub(super) async fn record<F, O>(
    journal: &MarketJournal,
    entry: ExchangeAdminOperation,
    send: F,
    observe: O,
) -> Result<ExchangeAdminExecution, String>
where
    F: std::future::Future<Output = Result<String, String>>,
    O: std::future::Future<Output = Result<Option<ExchangeAdminOutcome>, String>>,
{
    journal.reserve_exchange_admin(entry.clone())?;
    let _ = send.await;
    let outcome = observe
        .await
        .ok()
        .flatten()
        .unwrap_or(ExchangeAdminOutcome::Pending);
    if outcome != ExchangeAdminOutcome::Pending {
        journal.finish_exchange_admin(&entry.message_id, outcome.clone())?;
    }
    Ok(ExchangeAdminExecution {
        message_id: entry.message_id,
        outcome,
    })
}
pub(super) async fn recheck(journal: &MarketJournal) -> Result<ExchangeAdminState, String> {
    for entry in journal
        .exchange_admin_state()?
        .entries
        .iter()
        .filter(|e| e.outcome == ExchangeAdminOutcome::Pending)
    {
        if let Some(outcome) = creation_receipt::recheck_exchange_admin(entry).await {
            journal.finish_exchange_admin(&entry.message_id, outcome)?;
        }
    }
    journal.exchange_admin_state()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    fn request() -> ExchangeAdminRequest {
        ExchangeAdminRequest::Rate {
            from: 1,
            to: 3,
            num: "19".into(),
            den: "20000".into(),
        }
    }
    fn entry(n: u8) -> ExchangeAdminOperation {
        ExchangeAdminOperation {
            message_id: format!("{n:064x}"),
            body_hash: "b".repeat(64),
            signer: "c".repeat(64),
            quote: ExchangeAdminQuote {
                request: request(),
                before: vec!["0".into(), "0".into(), "0".into(), "0".into(), "0".into()],
                owner_pubkey: "c".repeat(64),
                code_hash: "d".repeat(64),
            },
            expires_at: 2000000000,
            created_at: 123,
            outcome: ExchangeAdminOutcome::Pending,
        }
    }
    #[test]
    fn all_owner_changes_have_strict_integer_widths_and_pair_rules() {
        let good = [
            request(),
            ExchangeAdminRequest::Limits {
                from: 3,
                to: 1,
                min: "0".into(),
                max: u128::MAX.to_string(),
            },
            ExchangeAdminRequest::Enabled {
                from: 2,
                to: 1,
                enabled: false,
            },
            ExchangeAdminRequest::Refill {
                threshold: "1".into(),
                amount: "1000000000000".into(),
            },
            ExchangeAdminRequest::Sync { token: 3 },
        ];
        for r in good {
            assert!(input(&r).is_ok());
        }
        for value in [
            "0",
            "01",
            "1.0",
            "-1",
            "340282366920938463463374607431768211456",
        ] {
            assert!(input(&ExchangeAdminRequest::Rate {
                from: 1,
                to: 2,
                num: value.into(),
                den: "1".into()
            })
            .is_err());
        }
        assert!(input(&ExchangeAdminRequest::Limits {
            from: 1,
            to: 2,
            min: "2".into(),
            max: "1".into()
        })
        .is_err());
        assert!(input(&ExchangeAdminRequest::Enabled {
            from: 1,
            to: 1,
            enabled: true
        })
        .is_err());
        assert!(input(&ExchangeAdminRequest::Sync { token: 4 }).is_err());
        assert!(input(&ExchangeAdminRequest::Refill {
            threshold: "1000000000001".into(),
            amount: "1".into()
        })
        .is_err());
    }
    #[test]
    fn review_binds_owner_code_and_complete_previous_conditions() {
        let q = entry(1).quote;
        assert!(review(&q, &q, &q.owner_pubkey).is_ok());
        assert!(review(&q, &q, &"e".repeat(64)).is_err());
        for field in 0..3 {
            let mut changed = q.clone();
            match field {
                0 => changed.before[3] = "1".into(),
                1 => changed.code_hash = "e".repeat(64),
                _ => changed.owner_pubkey = "e".repeat(64),
            }
            assert!(review(&changed, &q, &changed.owner_pubkey).is_err());
        }
    }
    #[test]
    fn missing_snapshot_fields_and_unpriced_enable_fail_closed() {
        assert!(before(&request(), 0, |_, _| Ok(vec![])).is_err());
        let t = vec![
            Token::new("enabled", TokenValue::Bool(false)),
            u("rateNum", 0, 128),
            u("rateDen", 0, 128),
            u("minAmount", 0, 128),
            u("maxAmount", 0, 128),
        ];
        assert_eq!(
            before(
                &ExchangeAdminRequest::Enabled {
                    from: 1,
                    to: 2,
                    enabled: true
                },
                0,
                |_, _| Ok(t.clone())
            )
            .unwrap_err(),
            "EXCHANGE_ADMIN_NO_RATE"
        );
        assert!(before(
            &ExchangeAdminRequest::Enabled {
                from: 1,
                to: 2,
                enabled: false
            },
            0,
            |_, _| Ok(t.clone())
        )
        .is_ok());
        assert_eq!(
            before(&ExchangeAdminRequest::Sync { token: 1 }, 10, |_, _| Ok(
                vec![u("value0", 10, 128)]
            ))
            .unwrap_err(),
            "EXCHANGE_ADMIN_NO_EXCESS"
        );
    }
    #[tokio::test]
    async fn journal_is_written_before_send_and_unknown_receipt_survives_restart() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        let e = entry(1);
        let result = record(
            &j,
            e.clone(),
            async {
                assert!(j.ensure_clear(address()).is_err());
                Err("lost response".into())
            },
            async { Ok(None) },
        )
        .await
        .unwrap();
        assert_eq!(result.outcome, ExchangeAdminOutcome::Pending);
        let restart = MarketJournal::default();
        restart.init(&dir.0).unwrap();
        assert!(restart.exchange_admin_state().unwrap().blocked);
        assert!(restart
            .withdraw_state()
            .unwrap()
            .blocked_sources
            .contains(&"exchange".into()));
        assert!(restart.reserve_exchange_admin(entry(2)).is_err());
        restart
            .finish_exchange_admin(&e.message_id, ExchangeAdminOutcome::Applied)
            .unwrap();
        assert!(!restart.exchange_admin_state().unwrap().blocked);
        assert!(restart
            .finish_exchange_admin(&e.message_id, ExchangeAdminOutcome::Rejected)
            .is_err());
        let mut sent = false;
        assert!(record(
            &MarketJournal::default(),
            entry(3),
            async {
                sent = true;
                Ok("sent".into())
            },
            async { Ok(None) }
        )
        .await
        .is_err());
        assert!(!sent);
    }
    #[test]
    fn previous_journal_versions_migrate_without_discarding_wallet_operations() {
        for version in 1..=23 {
            let dir = TestDir::new();
            let p = dir.0.join("market_creations.v1.json");
            std::fs::write(
                &p,
                serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap(),
            )
            .unwrap();
            let j = MarketJournal::default();
            j.init(&dir.0).unwrap();
            j.reserve_exchange_admin(entry(1)).unwrap();
            let raw = std::fs::read_to_string(p).unwrap();
            assert!(raw.contains("\"version\":27"));
            assert!(!raw.contains("seckey"));
        }
    }
    #[test]
    fn damage_and_unidentified_requests_preserve_recovery_and_prevent_new_changes() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        j.quarantine_exchange_admin().unwrap();
        let restart = MarketJournal::default();
        restart.init(&dir.0).unwrap();
        assert!(restart.exchange_admin_state().unwrap().unidentified);
        assert!(restart.ensure_clear(address()).is_err());
        assert!(restart
            .withdraw_state()
            .unwrap()
            .blocked_sources
            .contains(&"exchange".into()));
        assert!(restart.reserve_exchange_admin(entry(1)).is_err());
        for variant in 0..4 {
            let dir = TestDir::new();
            let p = dir.0.join("market_creations.v1.json");
            let mut e = entry(1);
            match variant {
                0 => e.quote.before.pop(),
                1 => {
                    e.quote.owner_pubkey = "e".repeat(64);
                    None
                }
                2 => {
                    e.body_hash = "bad".into();
                    None
                }
                _ => {
                    e.quote.request = ExchangeAdminRequest::Sync { token: 4 };
                    None
                }
            };
            let raw = serde_json::to_vec(
                &serde_json::json!({"version":24,"entries":[],"exchange_admin_entries":[e]}),
            )
            .unwrap();
            std::fs::write(&p, &raw).unwrap();
            assert!(MarketJournal::default().init(&dir.0).is_err());
            assert_eq!(std::fs::read(p).unwrap(), raw);
        }
    }
    #[test]
    fn concurrent_reservations_allow_exactly_one_signed_request() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        let successes = std::thread::scope(|s| {
            (1..=8)
                .map(|n| {
                    let j = &j;
                    s.spawn(move || j.reserve_exchange_admin(entry(n)).is_ok())
                })
                .collect::<Vec<_>>()
                .into_iter()
                .map(|h| h.join().unwrap())
                .filter(|v| *v)
                .count()
        });
        assert_eq!(successes, 1);
    }
}

#[cfg(test)]
mod integration_tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    fn exchange() -> ExchangeAdminOperation {
        ExchangeAdminOperation {
            message_id: "a".repeat(64),
            body_hash: "b".repeat(64),
            signer: "c".repeat(64),
            quote: ExchangeAdminQuote {
                request: ExchangeAdminRequest::Enabled {
                    from: 1,
                    to: 2,
                    enabled: false,
                },
                before: vec!["1".into(), "1".into(), "2".into(), "0".into(), "0".into()],
                owner_pubkey: "c".repeat(64),
                code_hash: "d".repeat(64),
            },
            expires_at: 123,
            created_at: 123,
            outcome: ExchangeAdminOutcome::Pending,
        }
    }
    fn withdraw() -> super::super::admin_withdraw::WithdrawOperation {
        super::super::admin_withdraw::WithdrawOperation {
            message_id: "e".repeat(64),
            body_hash: "f".repeat(64),
            signer: "c".repeat(64),
            quote: WithdrawQuote {
                source: "exchange".into(),
                token: "USDC".into(),
                amount: "1".into(),
                dest: format!("0:{}", "f".repeat(64)),
                attached_native: "0".into(),
                available: u128::MAX.to_string(),
                owner_pubkey: "c".repeat(64),
                source_code_hash: "d".repeat(64),
                recipient_code_hash: "e".repeat(64),
            },
            expires_at: 123,
            created_at: 123,
            outcome: super::super::admin_withdraw::WithdrawOutcome::Pending,
        }
    }
    #[test]
    fn withdrawals_and_settings_share_the_same_atomic_exchange_lock() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        j.reserve_exchange_admin(exchange()).unwrap();
        assert!(j.reserve_withdraw(withdraw()).is_err());
        j.finish_exchange_admin(&exchange().message_id, ExchangeAdminOutcome::Rejected)
            .unwrap();
        j.reserve_withdraw(withdraw()).unwrap();
        assert!(j.reserve_exchange_admin(exchange()).is_err());
        assert!(j.exchange_admin_state().unwrap().blocked);
    }
    #[test]
    fn old_withdrawal_record_is_preserved_and_still_blocks_after_migration() {
        let dir = TestDir::new();
        let p = dir.0.join("market_creations.v1.json");
        let original = withdraw();
        std::fs::write(
            &p,
            serde_json::to_vec(
                &serde_json::json!({"version":23,"entries":[],"withdraw_entries":[original]}),
            )
            .unwrap(),
        )
        .unwrap();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        assert!(j.exchange_admin_state().unwrap().blocked);
        assert!(j.reserve_exchange_admin(exchange()).is_err());
        j.quarantine_exchange_admin().unwrap();
        assert_eq!(j.withdraw_state().unwrap().entries[0], original);
    }
    #[tokio::test]
    async fn disk_failure_never_sends_a_request_and_preserves_the_previous_journal() {
        for stage in ["write", "sync", "publish"] {
            let dir = TestDir::new();
            let j = MarketJournal::default();
            j.init(&dir.0).unwrap();
            let p = dir.0.join("market_creations.v1.json");
            let old = std::fs::read(&p).unwrap();
            let mut sent = false;
            crate::atomic_file::fail_once(stage);
            assert!(record(
                &j,
                exchange(),
                async {
                    sent = true;
                    Ok("sent".into())
                },
                async { Ok(None) }
            )
            .await
            .is_err());
            assert!(!sent);
            assert_eq!(std::fs::read(p).unwrap(), old);
        }
    }
}
