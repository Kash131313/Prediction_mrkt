#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ConfigDependency {
    pub key: u32,
    pub value: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct AdminConfigQuote {
    pub key: u32,
    pub old_value: String,
    pub new_value: String,
    pub owner_pubkey: String,
    pub dependencies: Vec<ConfigDependency>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum ConfigOutcome {
    Pending,
    Rejected,
    ConfigApplied {
        key: u32,
        old_value: String,
        new_value: String,
    },
    ConfigAppliedAfterChange {
        key: u32,
        old_value: String,
        new_value: String,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ConfigExecution {
    pub message_id: String,
    pub outcome: ConfigOutcome,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ConfigOperation {
    pub message_id: String,
    pub body_hash: String,
    pub signer: String,
    pub key: u32,
    pub old_value: String,
    pub new_value: String,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: ConfigOutcome,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LegacyConfigInput {
    pub version: u32,
    pub key: u32,
    pub value: String,
    pub state: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct LegacyConfigRecord {
    pub request: LegacyConfigInput,
    pub outcome: ConfigOutcome,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AdminConfigState {
    pub entries: Vec<ConfigOperation>,
    pub legacy: Option<LegacyConfigRecord>,
    pub blocked: bool,
}

pub(super) fn uint(value: &str) -> Result<BigUint, String> {
    if value.len() > 78
        || value.is_empty()
        || value.len() > 1 && value.starts_with('0')
        || !value.bytes().all(|b| b.is_ascii_digit())
    {
        return Err("ADMIN_CONFIG_INVALID".into());
    }
    let n = BigUint::parse_bytes(value.as_bytes(), 10).ok_or("ADMIN_CONFIG_INVALID")?;
    if n.bits() > 256 {
        return Err("ADMIN_CONFIG_INVALID".into());
    }
    Ok(n)
}
pub(super) fn keys() -> Vec<u32> {
    let mut result = vec![
        5, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 28, 29, 30, 31, 41, 54, 55,
        56, 57, 58, 59, 61, 63, 64, 65, 66, 67, 68, 69,
    ];
    for offset in [0, 1000, 2000] {
        result.extend([1, 2, 3, 4, 9, 10, 11, 40, 70].map(|k| k + offset));
    }
    result
}
pub(super) fn dependencies(key: u32) -> Vec<u32> {
    match key {
        5 => vec![6],
        23 => vec![24],
        24 => vec![25],
        25 => vec![24, 68],
        68 => vec![25],
        28 => vec![29],
        29 => vec![28],
        65 => vec![66],
        66 => vec![65, 67],
        67 => vec![66, 6, 69],
        69 => vec![67, 6],
        k if [10, 1010, 2010].contains(&k) => vec![k + 1],
        k if [11, 1011, 2011].contains(&k) => vec![k - 1],
        _ => vec![],
    }
}
fn validate_bounds(key: u32, value: &str) -> Result<BigUint, String> {
    if !keys().contains(&key) {
        return Err("ADMIN_CONFIG_INVALID".into());
    }
    let n = uint(value)?;
    let mut min = 0u64;
    let mut max = BigUint::from(u32::MAX);
    if [1, 2, 3, 4, 9, 10, 11, 40, 70].contains(&(key % 1000)) {
        max = BigUint::from(u128::MAX);
    }
    if [5, 41, 65, 66, 67, 69].contains(&key) {
        max = 100u32.into();
    }
    if [12, 13, 14].contains(&key) {
        min = 1;
    }
    if [15, 22, 23, 24, 25, 68].contains(&key) {
        max = 1000u32.into();
    }
    let limit = match key {
        26 => Some(255),
        30 | 54 => Some(300),
        31 => Some(400),
        55 => Some(100),
        56 => Some(1024),
        59 => Some(8),
        61 => Some(240),
        _ => None,
    };
    if let Some(limit) = limit {
        min = 1;
        max = BigUint::from(limit as u32);
    }
    if [57, 58, 63].contains(&key) {
        min = 1;
        max = BigUint::from(1_000_000_000_000u64);
    }
    if key == 64 {
        max = 1u32.into();
    }
    if n < BigUint::from(min) || n > max {
        return Err("ADMIN_CONFIG_INVALID".into());
    }
    Ok(n)
}
pub(super) fn validate(key: u32, value: &str, deps: &[ConfigDependency]) -> Result<(), String> {
    let n = validate_bounds(key, value)?;
    let expected = dependencies(key);
    if deps.len() != expected.len()
        || deps
            .iter()
            .zip(&expected)
            .any(|(d, k)| d.key != *k || uint(&d.value).is_err())
    {
        return Err("ADMIN_CONFIG_READ".into());
    }
    let d = |k| uint(&deps.iter().find(|d| d.key == k).unwrap().value).unwrap();
    let valid = match key {
        5 => &n + d(6) <= BigUint::from(100u32),
        23 => n < d(24),
        24 => n > BigUint::from(0u32) && n < d(25),
        25 => n > d(24) && (d(68) == BigUint::from(0u32) || n < d(68)),
        68 => n > d(25) && n <= BigUint::from(1000u32),
        28 => n <= d(29),
        29 => n >= d(28),
        65 => n <= d(66),
        66 => n >= d(65) && n <= d(67),
        67 => n >= d(66) && n <= d(6) && (d(69) == BigUint::from(0u32) || n <= d(69)),
        69 => n >= d(67) && n <= d(6),
        k if [10, 1010, 2010].contains(&k) => d(k + 1) == BigUint::from(0u32) || n <= d(k + 1),
        k if [11, 1011, 2011].contains(&k) => n == BigUint::from(0u32) || n >= d(k - 1),
        _ => true,
    };
    if !valid {
        return Err("ADMIN_CONFIG_RELATION".into());
    }
    Ok(())
}
pub(super) fn valid_outcome(
    key: u32,
    old: Option<&str>,
    new: &str,
    outcome: &ConfigOutcome,
) -> bool {
    match outcome {
        ConfigOutcome::Pending | ConfigOutcome::Rejected => true,
        ConfigOutcome::ConfigApplied {
            key: k,
            old_value,
            new_value,
        } => {
            *k == key
                && new_value == new
                && uint(old_value).is_ok()
                && old.map_or(true, |v| v == old_value)
        }
        ConfigOutcome::ConfigAppliedAfterChange {
            key: k,
            old_value,
            new_value,
        } => {
            *k == key
                && new_value == new
                && uint(old_value).is_ok()
                && old.is_some_and(|v| v != old_value)
        }
    }
}
fn hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub(super) fn valid_entry(e: &ConfigOperation) -> bool {
    hash(&e.message_id)
        && hash(&e.body_hash)
        && hash(&e.signer)
        && e.signer != "0".repeat(64)
        && keys().contains(&e.key)
        && uint(&e.old_value).is_ok()
        && validate_bounds(e.key, &e.new_value).is_ok()
        && e.expires_at > 0
        && valid_outcome(e.key, Some(&e.old_value), &e.new_value, &e.outcome)
}
pub(super) fn valid_legacy(e: &LegacyConfigRecord) -> bool {
    e.request.version == 1
        && e.request.state == "unconfirmed"
        && keys().contains(&e.request.key)
        && validate_bounds(e.request.key, &e.request.value).is_ok()
        && e.request.message_id.as_deref().map_or(true, hash)
        && valid_outcome(e.request.key, None, &e.request.value, &e.outcome)
        && (e.request.message_id.is_some() || e.outcome == ConfigOutcome::Pending)
}
pub(super) fn validate_review(
    current: &AdminConfigQuote,
    reviewed: &AdminConfigQuote,
    signer: &str,
) -> Result<(), String> {
    if current.owner_pubkey != signer {
        return Err("ADMIN_CONFIG_OWNER".into());
    }
    if current != reviewed {
        return Err("ADMIN_CONFIG_CHANGED".into());
    }
    if current.old_value == current.new_value {
        return Err("ADMIN_CONFIG_UNCHANGED".into());
    }
    Ok(())
}
