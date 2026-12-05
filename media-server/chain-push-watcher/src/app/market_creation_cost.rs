//! Creation terms read from one PM5 snapshot; no guessed fees or reputation.
use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreationQuote {
    pub wallet: String,
    pub bet_token: u32,
    pub is_private: bool,
    pub wants_fee: bool,
    pub deposit_nano: String,
    pub creation_fee_nano: String,
    pub publication_half_nano: String,
    pub min_bet_nano: String,
    pub max_bet_nano: String,
    pub platform_percent: u8,
    pub creator_percent: u8,
    pub min_duration: u32,
    pub max_duration: u32,
}

pub(super) fn from_snapshot(
    wallet: &str,
    token: u32,
    private: bool,
    wants_fee: bool,
    now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<CreationQuote, String> {
    token_id_str(token)?;
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) {
        return Err("Не удалось проверить кошелёк.".into());
    }
    let stats = get(
        "getCreatorStats",
        &[make_addr_token("creator", &canonical)?],
    )?;
    let reputation = tok_u32(&stats, "reputation")?;
    if tok_bool(&stats, "permanentBan")? || u64::from(tok_u32(&stats, "tempBanUntil")?) > now {
        return Err("Создание событий для этого кошелька недоступно.".into());
    }
    let mut config = |key: u32| -> Result<u128, String> {
        tok_u128(
            &get(
                "getConfig",
                &[Token::new(
                    "key",
                    TokenValue::Uint(AbiUint::new(key as u128, 32)),
                )],
            )?,
            "value0",
        )
    };
    let deposit_key = if reputation >= 700 {
        3
    } else if reputation >= 300 {
        2
    } else {
        1
    };
    let deposit = config(token_config_key(deposit_key, token))?;
    let fee = config(token_config_key(if private { 9 } else { 4 }, token))?;
    let min = config(token_config_key(10, token))?;
    let max = config(token_config_key(11, token))?;
    let platform = u8::try_from(config(5)?).map_err(|_| "Неверная комиссия платформы")?;
    let creator = if !private && wants_fee {
        let key = if u128::from(reputation) >= config(25)? {
            67
        } else if u128::from(reputation) >= config(24)? {
            66
        } else {
            65
        };
        u8::try_from(config(key)?).map_err(|_| "Неверная комиссия создателя")?
    } else {
        0
    };
    let min_duration = u32::try_from(config(28)?).map_err(|_| "Неверный срок события")?;
    let max_duration = u32::try_from(config(29)?).map_err(|_| "Неверный срок события")?;
    if min == 0
        || (max != 0 && max < min)
        || u16::from(platform) + u16::from(creator) > 100
        || min_duration == 0
        || max_duration < min_duration
    {
        return Err("Не удалось проверить условия создания. Обновите форму.".into());
    }
    Ok(CreationQuote {
        wallet: canonical,
        bet_token: token,
        is_private: private,
        wants_fee: !private && wants_fee,
        deposit_nano: if private {
            "0".into()
        } else {
            deposit.to_string()
        },
        creation_fee_nano: fee.to_string(),
        publication_half_nano: if private {
            (deposit / 2).to_string()
        } else {
            "0".into()
        },
        min_bet_nano: min.to_string(),
        max_bet_nano: max.to_string(),
        platform_percent: platform,
        creator_percent: creator,
        min_duration,
        max_duration,
    })
}

pub(super) fn units(value: &str) -> Result<u128, String> {
    if value.is_empty()
        || !value.bytes().all(|c| c.is_ascii_digit())
        || (value.len() > 1 && value.starts_with('0'))
    {
        return Err("Неверный формат суммы.".into());
    }
    value
        .parse()
        .map_err(|_| "Сумма превышает допустимый предел.".into())
}

pub(super) fn validate_payment(quote: &CreationQuote, amount: u128) -> Result<(), String> {
    let fee = units(&quote.creation_fee_nano)?;
    if quote.is_private {
        let stake = amount
            .checked_sub(fee)
            .ok_or("Сумма не покрывает сбор создания пари.")?;
        let min = units(&quote.min_bet_nano)?;
        let max = units(&quote.max_bet_nano)?;
        if stake == 0 || stake < min || (max != 0 && stake > max) {
            return Err("Ставка частного пари вне текущих лимитов.".into());
        }
    } else if amount
        != units(&quote.deposit_nano)?
            .checked_add(fee)
            .ok_or("Переполнение суммы создания.")?
    {
        return Err("Залог или сбор изменились. Заново проверьте условия создания.".into());
    }
    Ok(())
}

pub(super) fn validate_review(
    current: &CreationQuote,
    reviewed: &CreationQuote,
    amount: u128,
    betting_deadline: u32,
    deadline: u32,
    now: u64,
) -> Result<(), String> {
    if current != reviewed {
        return Err(
            "Условия создания изменились. Закройте подтверждение и заново проверьте форму.".into(),
        );
    }
    validate_payment(current, amount)?;
    let duration = u64::from(deadline)
        .checked_sub(now)
        .ok_or("Срок события истёк.")?;
    if u64::from(betting_deadline) <= now
        || betting_deadline > deadline
        || duration < u64::from(current.min_duration)
        || duration > u64::from(current.max_duration)
    {
        return Err("Сроки события вне текущих лимитов. Обновите форму.".into());
    }
    Ok(())
}

pub(super) fn validate_batch(tokens: &[MultiTokenCreateInput]) -> Result<Vec<u128>, String> {
    if tokens.is_empty() || tokens.len() > 3 {
        return Err("Выберите от 1 до 3 валют.".into());
    }
    let mut seen = HashSet::new();
    tokens
        .iter()
        .map(|t| {
            token_id_str(t.bet_token)?;
            if !seen.insert(t.bet_token) || t.quote.bet_token != t.bet_token || t.quote.is_private {
                return Err("Недопустимая или повторная валюта события.".into());
            }
            let amount = units(&t.deposit_nano)?;
            validate_payment(&t.quote, amount)?;
            Ok(amount)
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const USER: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    fn fixture(token: u32, private: bool, rating: u32) -> CreationQuote {
        snapshot(token, private, rating, None).unwrap()
    }
    fn snapshot(
        token: u32,
        private: bool,
        rating: u32,
        changed: Option<(u32, u128)>,
    ) -> Result<CreationQuote, String> {
        from_snapshot(USER, token, private, true, 100, |name, input| {
            let uint = |name: &str, value: u128, bits| {
                Token::new(name, TokenValue::Uint(AbiUint::new(value, bits)))
            };
            Ok(if name == "getCreatorStats" {
                vec![
                    uint("reputation", rating as u128, 32),
                    Token::new("permanentBan", TokenValue::Bool(false)),
                    uint("tempBanUntil", 0, 32),
                ]
            } else {
                let key = tok_u32(input, "key")?;
                let value = if let Some((_, v)) = changed.filter(|(k, _)| *k == key) {
                    v
                } else {
                    match key % 1000 {
                        1 => 101,
                        2 => 21,
                        3 => 11,
                        4 => 7,
                        9 => 3,
                        10 => 1,
                        11 => 0,
                        5 => 2,
                        24 => 600,
                        25 => 800,
                        65 => 1,
                        66 => 2,
                        67 => 3,
                        28 => 10,
                        29 => 1000,
                        _ => panic!("unexpected config"),
                    }
                };
                vec![uint("value0", value, 128)]
            })
        })
    }
    #[test]
    fn public_and_private_costs_follow_rank_fee_key_and_even_publication_deposit() {
        for token in [1, 2, 3] {
            for (rating, deposit, creator) in [
                (299, 101, 1),
                (300, 21, 1),
                (599, 21, 1),
                (600, 21, 2),
                (699, 21, 2),
                (700, 11, 2),
                (800, 11, 3),
            ] {
                let public = fixture(token, false, rating);
                assert_eq!(public.deposit_nano, deposit.to_string());
                assert_eq!(public.creator_percent, creator);
                assert!(validate_payment(&public, deposit + 7).is_ok());
                assert!(validate_payment(&public, deposit + 6).is_err());
                assert!(validate_payment(&public, deposit + 8).is_err());
                let private = fixture(token, true, rating);
                assert_eq!(private.deposit_nano, "0");
                assert_eq!(private.creation_fee_nano, "3");
                assert_eq!(private.publication_half_nano, (deposit / 2).to_string());
                assert_eq!(private.creator_percent, 0);
                assert!(!private.wants_fee);
                assert!(validate_payment(&private, 4).is_ok());
                assert!(validate_payment(&private, 3).is_err());
            }
        }
    }
    #[test]
    fn fees_limits_and_payments_keep_every_unit_and_reject_overflow() {
        for token in [1, 2, 3] {
            let mut quote = fixture(token, true, 500);
            quote.min_bet_nano = "9007199254740993".into();
            quote.max_bet_nano = "9007199254740994".into();
            assert!(validate_payment(&quote, 9_007_199_254_740_995).is_err());
            assert!(validate_payment(&quote, 9_007_199_254_740_996).is_ok());
            assert!(validate_payment(&quote, 9_007_199_254_740_997).is_ok());
            assert!(validate_payment(&quote, 9_007_199_254_740_998).is_err());
            let mut public = fixture(token, false, 500);
            public.deposit_nano = u128::MAX.to_string();
            assert!(validate_payment(&public, u128::MAX).is_err());
        }
        for text in [
            "",
            "00",
            "+1",
            "1.0",
            "1e3",
            "-1",
            "340282366920938463463374607431768211456",
        ] {
            assert!(units(text).is_err());
        }
        assert_eq!(units(&u128::MAX.to_string()).unwrap(), u128::MAX);
    }
    #[test]
    fn review_detects_changed_terms_even_when_total_payment_is_unchanged() {
        let old = fixture(3, false, 500);
        let mut changed = old.clone();
        changed.deposit_nano = "20".into();
        changed.creation_fee_nano = "8".into();
        assert!(validate_review(&changed, &old, 28, 200, 300, 100).is_err());
        for mutation in [0, 1, 2, 3] {
            let mut current = old.clone();
            match mutation {
                0 => current.wallet = PM_ADDRESS.into(),
                1 => current.creator_percent = 3,
                2 => current.min_bet_nano = "2".into(),
                _ => current.bet_token = 2,
            }
            assert!(validate_review(&current, &old, 28, 200, 300, 100).is_err());
        }
        assert!(validate_review(&old, &old, 28, 101, 110, 100).is_ok());
        for (bet, end) in [(100, 300), (301, 300), (200, 109), (200, 1101)] {
            assert!(validate_review(&old, &old, 28, bet, end, 100).is_err());
        }
    }
    #[test]
    fn entire_batch_is_checked_before_any_send_including_late_invalid_entries() {
        let entry = |token| MultiTokenCreateInput {
            bet_token: token,
            deposit_nano: "28".into(),
            quote: fixture(token, false, 500),
        };
        assert_eq!(
            validate_batch(&[entry(1), entry(2), entry(3)]).unwrap(),
            vec![28, 28, 28]
        );
        assert!(validate_batch(&[]).is_err());
        assert!(validate_batch(&[entry(1), entry(1)]).is_err());
        assert!(validate_batch(&[entry(1), entry(2), entry(3), entry(1)]).is_err());
        let mut last = entry(3);
        last.deposit_nano = "+28".into();
        assert!(validate_batch(&[entry(1), last]).is_err());
        let mut last = entry(3);
        last.quote.is_private = true;
        assert!(validate_batch(&[entry(1), last]).is_err());
    }
    #[test]
    fn missing_snapshot_unknown_currency_and_invalid_config_never_use_defaults() {
        assert!(from_snapshot(USER, 1, false, false, 100, |_, _| Err("offline".into())).is_err());
        assert!(from_snapshot(USER, 1, false, false, 100, |_, _| Ok(vec![])).is_err());
        for token in [0, 4] {
            assert!(snapshot(token, false, 500, None).is_err());
        }
        for (key, value) in [(10, 0), (5, 101), (5, 256), (28, 0), (29, 9)] {
            assert!(snapshot(1, false, 500, Some((key, value))).is_err());
        }
        let foreign = format!("{}::{}", "f".repeat(64), &USER[2..]);
        assert!(from_snapshot(&foreign, 1, false, false, 100, |_, _| panic!(
            "foreign wallet"
        ))
        .is_err());
    }
}
