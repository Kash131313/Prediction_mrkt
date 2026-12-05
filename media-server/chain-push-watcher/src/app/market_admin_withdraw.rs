//! Exact owner withdrawals. PM reserves remain unavailable until protected accounting exists.
use super::{AbiUint, MarketJournal, Token, TokenValue};
use crate::blockchain::{self, MSIG_ABI_JSON, MULTISIG_ADDRESS};
use num_traits::ToPrimitive;
use serde::{Deserialize, Serialize};
use tvm_block::MsgAddressInt;
const EXCHANGE_ABI: &str = include_str!("../../assets/ExchangeVault5.abi.json");
const EXCHANGE_DECODE_ABI: &str = include_str!("../../assets/ExchangeVault5_decode.abi.json");
pub const NATIVE_RESERVE: u128 = 10_000_000;
pub const ATTACHED_NATIVE: u128 = 25_000_000;
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WithdrawQuote {
    pub source: String,
    pub token: String,
    pub amount: String,
    pub dest: String,
    pub attached_native: String,
    pub available: String,
    pub owner_pubkey: String,
    pub source_code_hash: String,
    pub recipient_code_hash: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum WithdrawOutcome {
    Pending,
    Rejected,
    Delivered { payment_id: String },
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct WithdrawOperation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub quote: WithdrawQuote,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: WithdrawOutcome,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WithdrawState {
    pub entries: Vec<WithdrawOperation>,
    pub blocked_sources: Vec<String>,
    pub unidentified: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct WithdrawExecution {
    pub message_id: String,
    pub outcome: WithdrawOutcome,
}
pub(super) fn hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(super) fn amount(s: &str) -> Result<u128, String> {
    if s.is_empty()
        || s.len() > 39
        || s.len() > 1 && s.starts_with('0')
        || !s.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("WITHDRAW_AMOUNT".into());
    }
    s.parse().map_err(|_| "WITHDRAW_AMOUNT".into())
}
pub(super) fn token_id(s: &str) -> Result<u32, String> {
    match s {
        "NACKL" => Ok(1),
        "SHELL" => Ok(2),
        "USDC" => Ok(3),
        "VMSHELL" => Ok(0),
        _ => Err("WITHDRAW_UNSUPPORTED".into()),
    }
}
pub(super) fn address(s: &str) -> Result<String, String> {
    let raw = if let Some((dapp, id)) = s.split_once("::") {
        if !dapp.eq_ignore_ascii_case(blockchain::DAPP_ID) || !hash(id) {
            return Err("WITHDRAW_ADDRESS".into());
        }
        format!("0:{}", id.to_lowercase())
    } else {
        s.to_lowercase()
    };
    let a = raw
        .parse::<MsgAddressInt>()
        .map_err(|_| "WITHDRAW_ADDRESS")?;
    if !matches!(a, MsgAddressInt::AddrStd(_))
        || !raw.starts_with("0:")
        || raw == format!("0:{}", "0".repeat(64))
    {
        return Err("WITHDRAW_ADDRESS".into());
    }
    Ok(a.to_string())
}
pub(super) fn source(s: &str) -> Result<&'static str, String> {
    match s {
        "msig" => Ok(MULTISIG_ADDRESS),
        "exchange" => Ok(crate::exchange::exchange_vault_address()),
        "pm" => Err("WITHDRAW_PM_PROTECTED".into()),
        _ => Err("WITHDRAW_UNSUPPORTED".into()),
    }
}
pub(super) fn abi(s: &str) -> (&'static str, &'static str, &'static str) {
    if s == "exchange" {
        (EXCHANGE_ABI, EXCHANGE_DECODE_ABI, "withdraw")
    } else {
        (MSIG_ABI_JSON, MSIG_ABI_JSON, "sendTransaction")
    }
}
fn uint(tokens: &[Token], name: &str) -> Result<num_bigint::BigUint, String> {
    tokens
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Uint(n) if t.name == name => Some(n.number.clone()),
            _ => None,
        })
        .ok_or("WITHDRAW_READ".into())
}
fn single_custodian(parameters: &[Token], custodians: &[Token]) -> Result<String, String> {
    if uint(parameters, "requiredTxnConfirms")?.to_u8() != Some(1) {
        return Err("WITHDRAW_MULTISIG_POLICY".into());
    }
    let values = custodians
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Array(_, v) if t.name == "custodians" => Some(v),
            _ => None,
        })
        .ok_or("WITHDRAW_READ")?;
    if values.len() != 1 {
        return Err("WITHDRAW_MULTISIG_POLICY".into());
    }
    let TokenValue::Tuple(fields) = &values[0] else {
        return Err("WITHDRAW_READ".into());
    };
    let n = fields
        .iter()
        .find_map(|t| match &t.value {
            TokenValue::Optional(_, Some(v)) if t.name == "owner_pubkey" => match v.as_ref() {
                TokenValue::Uint(n) => Some(n.number.clone()),
                _ => None,
            },
            _ => None,
        })
        .ok_or("WITHDRAW_MULTISIG_POLICY")?;
    if n.bits() > 256 || n == num_bigint::BigUint::from(0u8) {
        return Err("WITHDRAW_OWNER".into());
    }
    Ok(format!("{n:064x}"))
}
pub async fn quote(
    source_name: &str,
    token: &str,
    raw: &str,
    dest: &str,
) -> Result<WithdrawQuote, String> {
    let src = source(source_name)?;
    let token_number = token_id(token)?;
    let n = amount(raw)?;
    if n == 0 || source_name == "exchange" && token_number == 0 {
        return Err("WITHDRAW_UNSUPPORTED".into());
    }
    let dest = address(dest)?;
    if dest == src {
        return Err("WITHDRAW_ADDRESS".into());
    }
    let account = super::fetch_account_boc_mode(src, false)
        .await
        .map_err(|_| "WITHDRAW_READ")?;
    let recipient = super::fetch_account_boc_mode(&dest, false)
        .await
        .map_err(|_| "WITHDRAW_RECIPIENT")?;
    if recipient.get_addr().map(ToString::to_string).as_deref() != Some(&dest) {
        return Err("WITHDRAW_RECIPIENT".into());
    }
    let recipient_code_hash = hex::encode(
        recipient
            .get_code()
            .ok_or("WITHDRAW_RECIPIENT")?
            .repr_hash()
            .as_slice(),
    );
    let source_code_hash = hex::encode(
        account
            .get_code()
            .ok_or("WITHDRAW_READ")?
            .repr_hash()
            .as_slice(),
    );
    let b = account.balance().ok_or("WITHDRAW_READ")?;
    let actual = if token_number == 0 {
        b.grams.as_u128()
    } else {
        *blockchain::ecc_balances_nano(b)
            .map_err(|_| "WITHDRAW_READ")?
            .get(&token_number)
            .ok_or("WITHDRAW_READ")?
    };
    let attached = if source_name == "msig" && token_number > 0 {
        ATTACHED_NATIVE
    } else {
        0
    };
    let spend = if token_number == 0 { n } else { attached };
    if n > actual
        || spend
            .checked_add(NATIVE_RESERVE)
            .is_none_or(|n| n > b.grams.as_u128())
    {
        return Err("WITHDRAW_BALANCE".into());
    }
    let (input, decode, _) = abi(source_name);
    let source_name = source_name.to_owned();
    let token = token.to_owned();
    let raw = raw.to_owned();
    tokio::task::spawn_blocking(move || {
        let read = |name, args: &[Token]| {
            super::run_abi_getter_on_account(&account, src, input, decode, name, args)
                .map_err(|_| "WITHDRAW_READ".to_string())
        };
        let owner = if source_name == "exchange" {
            let n = uint(&read("getOwnerPubkey", &[])?, "value0")?;
            if n == num_bigint::BigUint::from(0u8) || n.bits() > 256 {
                return Err("WITHDRAW_OWNER".into());
            }
            format!("{n:064x}")
        } else {
            single_custodian(&read("getParameters", &[])?, &read("getCustodians", &[])?)?
        };
        let available = if source_name == "exchange" {
            let tracked = uint(
                &read(
                    "getPoolBalance",
                    &[Token::new(
                        "tokenId",
                        TokenValue::Uint(AbiUint::new(token_number as u128, 32)),
                    )],
                )?,
                "value0",
            )?
            .to_u128()
            .ok_or("WITHDRAW_READ")?;
            actual.min(tracked)
        } else {
            actual
        };
        if n > available {
            return Err("WITHDRAW_BALANCE".into());
        }
        Ok(WithdrawQuote {
            source: source_name,
            token,
            amount: raw,
            dest,
            attached_native: attached.to_string(),
            available: available.to_string(),
            owner_pubkey: owner,
            source_code_hash,
            recipient_code_hash,
        })
    })
    .await
    .map_err(|_| "WITHDRAW_READ".to_string())?
}
pub(super) fn valid_quote(q: &WithdrawQuote) -> bool {
    let Ok(t) = token_id(&q.token) else {
        return false;
    };
    let Ok(n) = amount(&q.amount) else {
        return false;
    };
    source(&q.source).is_ok()
        && n > 0
        && amount(&q.available).is_ok_and(|a| a >= n)
        && address(&q.dest).is_ok_and(|a| a == q.dest)
        && source(&q.source).is_ok_and(|a| a != q.dest)
        && q.attached_native
            == if q.source == "msig" && t > 0 {
                ATTACHED_NATIVE.to_string()
            } else {
                "0".into()
            }
        && !(q.source == "exchange" && t == 0)
        && hash(&q.owner_pubkey)
        && q.owner_pubkey != "0".repeat(64)
        && hash(&q.source_code_hash)
        && hash(&q.recipient_code_hash)
}
pub(super) fn valid_entry(e: &WithdrawOperation) -> bool {
    valid_quote(&e.quote)
        && hash(&e.message_id)
        && hash(&e.body_hash)
        && e.signer == e.quote.owner_pubkey
        && e.expires_at > 0
        && match &e.outcome {
            WithdrawOutcome::Delivered { payment_id } => {
                hash(payment_id) && payment_id != &e.message_id
            }
            _ => true,
        }
}
pub(super) fn input(q: &WithdrawQuote) -> Result<Vec<Token>, String> {
    if !valid_quote(q) {
        return Err("WITHDRAW_READ".into());
    }
    let dest = q
        .dest
        .parse::<tvm_block::MsgAddress>()
        .map_err(|_| "WITHDRAW_ADDRESS")?;
    let n = amount(&q.amount)?;
    let token = token_id(&q.token)?;
    let mut args = vec![Token::new("dest", TokenValue::Address(dest))];
    if q.source == "exchange" {
        args.push(Token::new(
            "tokenId",
            TokenValue::Uint(AbiUint::new(token as u128, 32)),
        ));
        args.push(Token::new("amount", TokenValue::Uint(AbiUint::new(n, 128))));
    } else {
        let mut cc = std::collections::BTreeMap::new();
        if token > 0 {
            cc.insert(
                token.to_string(),
                TokenValue::VarUint(32, num_bigint::BigUint::from(n)),
            );
        }
        args.extend([
            Token::new(
                "value",
                TokenValue::Uint(AbiUint::new(
                    if token == 0 { n } else { ATTACHED_NATIVE },
                    128,
                )),
            ),
            Token::new(
                "cc",
                TokenValue::Map(
                    tvm_abi::ParamType::Uint(32),
                    tvm_abi::ParamType::VarUint(32),
                    cc,
                ),
            ),
            Token::new("bounce", TokenValue::Bool(false)),
            Token::new("flags", TokenValue::Uint(AbiUint::new(1, 8))),
            Token::new(
                "payload",
                TokenValue::Cell(
                    tvm_types::BuilderData::new()
                        .into_cell()
                        .map_err(|_| "WITHDRAW_READ")?,
                ),
            ),
        ]);
    }
    Ok(args)
}
pub async fn execute(
    journal: &MarketJournal,
    key: &str,
    reviewed: &WithdrawQuote,
) -> Result<WithdrawExecution, String> {
    use zeroize::Zeroizing;
    source(&reviewed.source)?;
    if journal
        .withdraw_state()
        .map_err(|_| "WITHDRAW_PREFLIGHT")?
        .blocked_sources
        .contains(&reviewed.source)
    {
        return Err("WITHDRAW_PENDING".into());
    }
    let bytes = Zeroizing::new(hex::decode(key).map_err(|_| "WITHDRAW_OWNER")?);
    let bytes: &[u8; 32] = bytes.as_slice().try_into().map_err(|_| "WITHDRAW_OWNER")?;
    let signer = hex::encode(
        ed25519_dalek::SigningKey::from_bytes(bytes)
            .verifying_key()
            .to_bytes(),
    );
    let fresh = quote(
        &reviewed.source,
        &reviewed.token,
        &reviewed.amount,
        &reviewed.dest,
    )
    .await
    .map_err(|e| format!("WITHDRAW_PREFLIGHT:{e}"))?;
    if signer != fresh.owner_pubkey {
        return Err("WITHDRAW_OWNER".into());
    }
    if &fresh != reviewed {
        return Err("WITHDRAW_CHANGED".into());
    }
    let (abi, _, method) = abi(&reviewed.source);
    let prepared = blockchain::prepare_external_message(
        source(&reviewed.source)?,
        abi,
        method,
        &input(&fresh).map_err(|_| "WITHDRAW_PREFLIGHT")?,
        key,
        &signer,
        blockchain::DAPP_ID,
    )
    .map_err(|_| "WITHDRAW_PREFLIGHT")?;
    let entry = WithdrawOperation {
        message_id: prepared.message_id.clone(),
        body_hash: prepared.body_hash.clone(),
        signer,
        quote: fresh,
        expires_at: prepared.expires_at,
        created_at: super::now_millis(),
        outcome: WithdrawOutcome::Pending,
    };
    record(
        journal,
        entry.clone(),
        blockchain::send_prepared_message(&prepared),
        super::creation_receipt::wait_for_withdraw(&entry),
    )
    .await
}
pub(super) async fn record<F, O>(
    journal: &MarketJournal,
    entry: WithdrawOperation,
    send: F,
    observe: O,
) -> Result<WithdrawExecution, String>
where
    F: std::future::Future<Output = Result<String, String>>,
    O: std::future::Future<Output = Option<WithdrawOutcome>>,
{
    journal.reserve_withdraw(entry.clone()).map_err(|e| {
        if e == "WITHDRAW_PENDING" {
            e
        } else {
            "WITHDRAW_RESERVATION".into()
        }
    })?;
    let _ = send.await;
    let outcome = observe.await.unwrap_or(WithdrawOutcome::Pending);
    if outcome != WithdrawOutcome::Pending {
        journal.finish_withdraw(&entry.message_id, outcome.clone())?;
    }
    Ok(WithdrawExecution {
        message_id: entry.message_id,
        outcome,
    })
}
pub async fn recheck(journal: &MarketJournal) -> Result<WithdrawState, String> {
    for e in journal
        .withdraw_state()?
        .entries
        .iter()
        .filter(|e| e.outcome == WithdrawOutcome::Pending)
    {
        if let Some(outcome) = super::creation_receipt::recheck_withdraw(e).await {
            journal.finish_withdraw(&e.message_id, outcome)?;
        }
    }
    journal.withdraw_state()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    pub(super) fn entry(n: u8, src: &str) -> WithdrawOperation {
        WithdrawOperation {
            message_id: format!("{n:064x}"),
            body_hash: "b".repeat(64),
            signer: "c".repeat(64),
            quote: WithdrawQuote {
                source: src.into(),
                token: "USDC".into(),
                amount: "9007199254740993".into(),
                dest: format!("0:{}", "f".repeat(64)),
                attached_native: if src == "msig" {
                    ATTACHED_NATIVE.to_string()
                } else {
                    "0".into()
                },
                available: u128::MAX.to_string(),
                owner_pubkey: "c".repeat(64),
                source_code_hash: "d".repeat(64),
                recipient_code_hash: "e".repeat(64),
            },
            expires_at: 100,
            created_at: 123,
            outcome: WithdrawOutcome::Pending,
        }
    }
    #[test]
    fn exact_input_values_flags_and_supported_sources_are_checked() {
        for src in ["msig", "exchange"] {
            for n in [1, 9_007_199_254_740_993, u128::MAX] {
                let mut e = entry(1, src);
                e.quote.amount = n.to_string();
                assert!(valid_entry(&e));
                let args = input(&e.quote).unwrap();
                if src == "exchange" {
                    assert_eq!(uint(&args, "amount").unwrap().to_u128(), Some(n));
                } else {
                    assert_eq!(uint(&args, "flags").unwrap().to_u8(), Some(1));
                    assert_eq!(
                        uint(&args, "value").unwrap().to_u128(),
                        Some(ATTACHED_NATIVE)
                    );
                }
            }
        }
        for raw in [
            "",
            "01",
            "-1",
            "1.5",
            "1e3",
            "340282366920938463463374607431768211456",
        ] {
            assert!(amount(raw).is_err());
        }
        assert!(source("pm").is_err());
        assert!(source("dappconfig").is_err());
        assert!(address(&format!("{}::{}", "a".repeat(64), "f".repeat(64))).is_err());
        assert!(address(&format!("{}::{}", blockchain::DAPP_ID, "f".repeat(64))).is_ok());
        let mut bad = entry(1, "exchange");
        bad.quote.token = "VMSHELL".into();
        assert!(!valid_entry(&bad));
    }
    #[tokio::test]
    async fn durable_reservation_precedes_send_and_unknown_results_survive_restart() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        let e = entry(1, "msig");
        let result = record(
            &j,
            e.clone(),
            async {
                assert!(j
                    .withdraw_state()
                    .unwrap()
                    .blocked_sources
                    .contains(&"msig".into()));
                Err("lost transport reply".into())
            },
            async { None },
        )
        .await
        .unwrap();
        assert_eq!(result.outcome, WithdrawOutcome::Pending);
        let restored = MarketJournal::default();
        restored.init(&dir.0).unwrap();
        assert!(record(
            &restored,
            entry(2, "msig"),
            async { panic!("must not resend") },
            async { panic!("must not observe") }
        )
        .await
        .is_err());
        assert!(restored.reserve_withdraw(entry(2, "exchange")).is_ok());
        restored
            .finish_withdraw(
                &e.message_id,
                WithdrawOutcome::Delivered {
                    payment_id: "f".repeat(64),
                },
            )
            .unwrap();
        assert!(!restored
            .withdraw_state()
            .unwrap()
            .blocked_sources
            .contains(&"msig".into()));
        assert!(restored
            .finish_withdraw(&e.message_id, WithdrawOutcome::Rejected)
            .is_err());
        let stored = std::fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();
        assert!(!stored.contains("seckey"));
        assert!(!stored.contains("password"));
    }
    #[test]
    fn quarantine_and_corrupt_records_never_authorize_a_new_transfer() {
        let dir = TestDir::new();
        let j = MarketJournal::default();
        j.init(&dir.0).unwrap();
        j.quarantine_withdraw().unwrap();
        let restored = MarketJournal::default();
        restored.init(&dir.0).unwrap();
        assert_eq!(restored.withdraw_state().unwrap().blocked_sources.len(), 3);
        assert!(restored.reserve_withdraw(entry(1, "msig")).is_err());
        let mut e = entry(1, "msig");
        e.signer = "d".repeat(64);
        assert!(!valid_entry(&e));
        e = entry(1, "msig");
        e.outcome = WithdrawOutcome::Delivered {
            payment_id: e.message_id.clone(),
        };
        assert!(!valid_entry(&e));
    }
    #[test]
    fn previous_journals_are_readable_and_pending_entries_cannot_share_an_identity() {
        for version in 1..=20 {
            let dir = TestDir::new();
            std::fs::write(
                dir.0.join("market_creations.v1.json"),
                serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap(),
            )
            .unwrap();
            let j = MarketJournal::default();
            j.init(&dir.0).unwrap();
            j.reserve_withdraw(entry(1, "msig")).unwrap();
            assert!(j.reserve_withdraw(entry(1, "exchange")).is_err());
            let raw: serde_json::Value = serde_json::from_slice(
                &std::fs::read(dir.0.join("market_creations.v1.json")).unwrap(),
            )
            .unwrap();
            assert_eq!(raw["version"], 27);
        }
    }
    #[test]
    fn multiple_confirmations_and_unknown_custodians_cannot_be_bypassed() {
        let p = vec![Token::new(
            "requiredTxnConfirms",
            TokenValue::Uint(AbiUint::new(1, 8)),
        )];
        let c = TokenValue::Tuple(vec![Token::new(
            "owner_pubkey",
            TokenValue::Optional(
                tvm_abi::ParamType::Uint(256),
                Some(Box::new(TokenValue::Uint(AbiUint::new(1, 256)))),
            ),
        )]);
        let owners = |v| {
            vec![Token::new(
                "custodians",
                TokenValue::Array(tvm_abi::ParamType::Tuple(vec![]), v),
            )]
        };
        assert_eq!(
            single_custodian(&p, &owners(vec![c.clone()])).unwrap(),
            format!("{:064x}", 1)
        );
        assert!(single_custodian(&p, &owners(vec![c.clone(), c.clone()])).is_err());
        assert!(single_custodian(
            &[Token::new(
                "requiredTxnConfirms",
                TokenValue::Uint(AbiUint::new(2, 8))
            )],
            &owners(vec![c])
        )
        .is_err());
    }
}
