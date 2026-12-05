//! Exact configuration review and receipts. No secrets or reusable messages.
use super::{AbiUint, MarketJournal, Token, TokenValue};
use num_bigint::BigUint;
use serde::{Deserialize, Serialize};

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
        56, 57, 58, 59, 61, 63, 64, 65, 66, 67,
    ];
    for offset in [0, 1000, 2000] {
        result.extend([1, 2, 3, 4, 9, 10, 11, 40].map(|k| k + offset));
    }
    result
}
pub(super) fn dependencies(key: u32) -> Vec<u32> {
    match key {
        5 => vec![6],
        23 => vec![24],
        24 => vec![23, 25],
        25 => vec![24],
        28 => vec![29],
        29 => vec![28],
        65 => vec![66],
        66 => vec![65, 67],
        67 => vec![66, 6],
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
    if [1, 2, 3, 4, 9, 10, 11, 40].contains(&(key % 1000)) {
        max = BigUint::from(u128::MAX);
    }
    if [5, 41, 65, 66, 67].contains(&key) {
        max = 100u32.into();
    }
    if [12, 13, 14].contains(&key) {
        min = 1;
    }
    if [15, 22, 23, 24, 25].contains(&key) {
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
        24 => n > d(23) && n < d(25),
        25 => n > d(24),
        28 => n <= d(29),
        29 => n >= d(28),
        65 => n <= d(66),
        66 => n >= d(65) && n <= d(67),
        67 => n >= d(66) && n <= d(6),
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
pub async fn get_quote(key: u32, value: &str) -> Result<AdminConfigQuote, String> {
    uint(value)?;
    if !keys().contains(&key) {
        return Err("ADMIN_CONFIG_INVALID".into());
    }
    let account = super::fetch_account_boc_mode(super::PM_ADDRESS, false).await?;
    let owner = super::pm_pubkey_from_account(&account)?;
    let value = value.to_owned();
    tokio::task::spawn_blocking(move || {
        let read = |k| -> Result<String, String> {
            let t = super::run_abi_getter_on_account(
                &account,
                super::PM_ADDRESS,
                super::PM_ABI_JSON,
                super::PM_ABI_DECODE_JSON,
                "getConfig",
                &[Token::new(
                    "key",
                    TokenValue::Uint(AbiUint::new(k as u128, 32)),
                )],
            )?;
            t.iter()
                .find_map(|t| match &t.value {
                    TokenValue::Uint(n) if t.name == "value0" => Some(n.number.to_string()),
                    _ => None,
                })
                .ok_or("ADMIN_CONFIG_READ".into())
        };
        let old_value = read(key)?;
        let dependencies = dependencies(key)
            .into_iter()
            .map(|key| {
                Ok(ConfigDependency {
                    key,
                    value: read(key)?,
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        validate(key, &value, &dependencies)?;
        Ok(AdminConfigQuote {
            key,
            old_value,
            new_value: value,
            owner_pubkey: owner,
            dependencies,
        })
    })
    .await
    .map_err(|_| "ADMIN_CONFIG_READ".to_string())?
}
pub(super) async fn record<F, O>(
    journal: &MarketJournal,
    entry: ConfigOperation,
    send: F,
    observe: O,
) -> Result<ConfigExecution, String>
where
    F: std::future::Future<Output = Result<String, String>>,
    O: std::future::Future<Output = Result<Option<ConfigOutcome>, String>>,
{
    journal.reserve_config(entry.clone()).map_err(|error| {
        if error == "ADMIN_CONFIG_PENDING" {
            error
        } else {
            "ADMIN_CONFIG_RESERVATION".into()
        }
    })?;
    let _ = send.await; // A lost transport reply must never authorize a resend.
    let outcome = observe.await.ok().flatten();
    if let Some(outcome) = outcome.filter(|o| *o != ConfigOutcome::Pending) {
        journal.finish_config(&entry.message_id, outcome.clone())?;
        Ok(ConfigExecution {
            message_id: entry.message_id,
            outcome,
        })
    } else {
        Ok(ConfigExecution {
            message_id: entry.message_id,
            outcome: ConfigOutcome::Pending,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    fn operation(n: u8) -> ConfigOperation {
        ConfigOperation {
            message_id: format!("{n:064x}"),
            body_hash: "b".repeat(64),
            signer: "c".repeat(64),
            key: 2010,
            old_value: "1".into(),
            new_value: "2".into(),
            expires_at: 123,
            created_at: 123,
            outcome: ConfigOutcome::Pending,
        }
    }
    fn admin() -> super::super::MarketOperation {
        serde_json::from_value(serde_json::json!({"message_id":"d".repeat(64),"wallet":super::super::PM_ADDRESS,"private":false,"deadline":0,"bet_token":1,"expires_at":123,"created_at":123,"outcome":{"state":"pending"},"admin":{"event_id":73,"refund_all":false,"pay_winners":false,"freeze_payouts":true,"winner":0,"reviewed_status":7,"body_hash":"e".repeat(64),"comment_hash":"f".repeat(64)}})).unwrap()
    }
    #[test]
    fn exact_ranges_and_related_values_are_checked_before_signing() {
        for (key, max) in [
            (59, 8),
            (61, 240),
            (26, 255),
            (30, 300),
            (31, 400),
            (54, 300),
            (55, 100),
            (56, 1024),
            (64, 1),
            (15, 1000),
        ] {
            assert!(validate(key, &max.to_string(), &[]).is_ok());
            assert!(validate(key, &(max + 1).to_string(), &[]).is_err());
        }
        let high = ConfigDependency {
            key: 2011,
            value: "0".into(),
        };
        assert!(validate(2010, &u128::MAX.to_string(), &[high]).is_ok());
        assert!(validate(
            2010,
            &(BigUint::from(u128::MAX) + BigUint::from(1u32)).to_string(),
            &[ConfigDependency {
                key: 2011,
                value: "0".into()
            }]
        )
        .is_err());
        assert!(validate(
            2010,
            "11",
            &[ConfigDependency {
                key: 2011,
                value: "10".into()
            }]
        )
        .is_err());
        assert!(validate(
            5,
            "91",
            &[ConfigDependency {
                key: 6,
                value: "10".into()
            }]
        )
        .is_err());
        for key in [23, 24, 25, 28, 29, 65, 66, 67] {
            assert!(validate(key, "10", &[]).is_err());
        }
        for value in ["", "01", "1e3", "-1", "1.5"] {
            assert!(uint(value).is_err());
        }
        assert!(
            uint(&((BigUint::from(1u32) << 256usize) - BigUint::from(1u32)).to_string()).is_ok()
        );
        assert!(uint(&(BigUint::from(1u32) << 256usize).to_string()).is_err());
    }
    #[test]
    fn changed_owner_previous_value_and_dependencies_require_a_new_review() {
        let quote = AdminConfigQuote {
            key: 2010,
            old_value: "1".into(),
            new_value: "2".into(),
            owner_pubkey: "c".repeat(64),
            dependencies: vec![ConfigDependency {
                key: 2011,
                value: "0".into(),
            }],
        };
        assert!(validate_review(&quote, &quote, &quote.owner_pubkey).is_ok());
        assert_eq!(
            validate_review(&quote, &quote, &"d".repeat(64)).unwrap_err(),
            "ADMIN_CONFIG_OWNER"
        );
        for n in 0..3 {
            let mut changed = quote.clone();
            match n {
                0 => changed.old_value = "3".into(),
                1 => changed.dependencies[0].value = "100".into(),
                _ => changed.new_value = "4".into(),
            };
            assert_eq!(
                validate_review(&changed, &quote, &quote.owner_pubkey).unwrap_err(),
                "ADMIN_CONFIG_CHANGED"
            );
        }
        let mut unchanged = quote;
        unchanged.new_value = unchanged.old_value.clone();
        assert_eq!(
            validate_review(&unchanged, &unchanged, &unchanged.owner_pubkey).unwrap_err(),
            "ADMIN_CONFIG_UNCHANGED"
        );
    }
    #[tokio::test]
    async fn reserve_precedes_send_unknown_survives_restart_and_confirmation_releases_lock() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let entry = operation(1);
        assert_eq!(
            record(
                &journal,
                entry.clone(),
                async {
                    assert!(journal.config_state().unwrap().blocked);
                    Err("lost response".into())
                },
                async { Ok(None) }
            )
            .await
            .unwrap()
            .outcome,
            ConfigOutcome::Pending
        );
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert!(record(
            &restarted,
            operation(2),
            async { panic!("must not send twice") },
            async { panic!("must not observe") }
        )
        .await
        .is_err());
        assert!(restarted.reserve(admin()).is_err());
        let applied = ConfigOutcome::ConfigApplied {
            key: 2010,
            old_value: "1".into(),
            new_value: "2".into(),
        };
        restarted
            .finish_config(&entry.message_id, applied.clone())
            .unwrap();
        restarted.finish_config(&entry.message_id, applied).unwrap();
        assert!(!restarted.config_state().unwrap().blocked);
        assert!(restarted
            .finish_config(&entry.message_id, ConfigOutcome::Rejected)
            .is_err());
        restarted.reserve(admin()).unwrap();
        assert!(restarted.reserve_config(operation(3)).is_err());
        let raw = std::fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();
        assert!(!raw.contains("password"));
        assert!(!raw.contains("seckey"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&raw).unwrap()["version"],
            27
        );
    }
    #[test]
    fn legacy_migration_is_idempotent_persisted_and_missing_identity_stays_blocked() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let input = LegacyConfigInput {
            version: 1,
            key: 2010,
            value: "1".into(),
            state: "unconfirmed".into(),
            message_id: None,
        };
        journal.migrate_config(input.clone()).unwrap();
        journal.migrate_config(input.clone()).unwrap();
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert!(restarted.config_state().unwrap().blocked);
        assert_eq!(
            restarted.config_state().unwrap().legacy.unwrap().request,
            input
        );
        assert!(restarted.reserve_config(operation(1)).is_err());
        assert!(restarted.reserve(admin()).is_err());
        assert!(restarted
            .finish_legacy_config(&input, ConfigOutcome::Rejected)
            .is_err());
        let mut wrong = input;
        wrong.value = "2".into();
        assert!(restarted.migrate_config(wrong).is_err());
    }
    #[test]
    fn confirmed_legacy_slot_can_capture_another_unknown_request_without_erasing_a_pending_guard() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let input = LegacyConfigInput {
            version: 1,
            key: 2010,
            value: "1".into(),
            state: "unconfirmed".into(),
            message_id: Some("a".repeat(64)),
        };
        journal.migrate_config(input.clone()).unwrap();
        journal
            .finish_legacy_config(&input, ConfigOutcome::Rejected)
            .unwrap();
        let mut next = input.clone();
        next.value = "2".into();
        next.message_id = None;
        journal.migrate_config(next.clone()).unwrap();
        journal.migrate_config(next.clone()).unwrap();
        assert!(journal.config_state().unwrap().blocked);
        assert_eq!(
            journal.config_state().unwrap().legacy.unwrap().request,
            next
        );
        assert!(journal.migrate_config(input).is_err());
        assert!(journal.reserve_config(operation(2)).is_err());
    }
    #[test]
    fn malformed_config_receipts_and_foreign_results_do_not_release_the_guard() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let entry = operation(1);
        journal.reserve_config(entry.clone()).unwrap();
        for outcome in [
            ConfigOutcome::ConfigApplied {
                key: 10,
                old_value: "1".into(),
                new_value: "2".into(),
            },
            ConfigOutcome::ConfigApplied {
                key: 2010,
                old_value: "0".into(),
                new_value: "2".into(),
            },
            ConfigOutcome::ConfigApplied {
                key: 2010,
                old_value: "1".into(),
                new_value: "3".into(),
            },
            ConfigOutcome::ConfigAppliedAfterChange {
                key: 2010,
                old_value: "1".into(),
                new_value: "2".into(),
            },
        ] {
            assert!(journal.finish_config(&entry.message_id, outcome).is_err());
        }
        assert!(journal.config_state().unwrap().blocked);
        journal
            .finish_config(
                &entry.message_id,
                ConfigOutcome::ConfigAppliedAfterChange {
                    key: 2010,
                    old_value: "3".into(),
                    new_value: "2".into(),
                },
            )
            .unwrap();
        assert!(!journal.config_state().unwrap().blocked);
    }
    #[tokio::test]
    async fn damaged_journal_never_polls_send_future_and_preserves_original_file() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let path = dir.0.join("market_creations.v1.json");
        std::fs::write(&path, "broken").unwrap();
        assert!(record(
            &journal,
            operation(1),
            async { panic!("must not send") },
            async { panic!("must not observe") }
        )
        .await
        .is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "broken");
    }
    #[test]
    fn concurrent_config_reservations_share_the_market_lock() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let successes = std::thread::scope(|scope| {
            let jobs: Vec<_> = (1..=8)
                .map(|n| {
                    let j = &journal;
                    scope.spawn(move || j.reserve_config(operation(n)).is_ok())
                })
                .collect();
            jobs.into_iter()
                .filter_map(|job| job.join().ok())
                .filter(|v| *v)
                .count()
        });
        assert_eq!(successes, 1);
    }
    #[test]
    fn old_journal_versions_are_preserved_when_config_is_first_recorded() {
        for version in 1..=19 {
            let dir = TestDir::new();
            let path = dir.0.join("market_creations.v1.json");
            std::fs::write(
                &path,
                serde_json::json!({"version":version,"entries":[admin()]}).to_string(),
            )
            .unwrap();
            let journal = MarketJournal::default();
            journal.init(&dir.0).unwrap();
            journal
                .finish(
                    super::super::PM_ADDRESS,
                    &"d".repeat(64),
                    super::super::MarketOutcome::Rejected,
                )
                .unwrap();
            journal.reserve_config(operation(1)).unwrap();
            assert_eq!(journal.list(super::super::PM_ADDRESS).unwrap().len(), 1);
        }
    }
}
