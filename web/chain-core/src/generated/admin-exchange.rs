use super::*;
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
