//! Exact primary-stake checks on one fresh PM snapshot before signing.
use super::*;

pub(super) fn validate_from_snapshot(
    event_id: u64, wallet: &str, outcome: u8, amount: u128, token: u32, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(), String> {
    if event_id == 0 || outcome == 0 || amount == 0 {
        return Err("Недопустимая ставка.".into());
    }
    token_id_str(token)?;
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) {
        return Err("Не удалось проверить адрес кошелька.".into());
    }
    make_addr_token("user", &canonical)?;
    let input = [event_id_token(event_id)];
    let actual_token = tok_u32(&get("getEventToken", &input)?, "value0")?;
    token_id_str(actual_token)?;
    if actual_token != token { return Err("Валюта события изменилась. Обновите карточку.".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    let timing = get("getEventTimingV2", &input)?;
    let deadline = tok_u32(&timing, "bettingDeadline")?;
    if tok_u8(&event, "status")? != 1 || deadline == 0 || now >= u64::from(deadline)
        || outcome > tok_u8(&event, "outcomeCount")? {
        return Err("Приём ставок на выбранный исход закрыт.".into());
    }
    let private = tok_bool(&event, "isPrivate")?;
    let is_creator = creation_receipt::same_address(&tok_address(&event, "creator")?, &canonical);
    if private && (!tok_bool(&event, "isPublished")? || is_creator
        || creation_receipt::same_address(&tok_address(&event, "opponent")?, &canonical)) {
        return Err("Для этого кошелька ставка в публичный пул недоступна.".into());
    }
    if is_creator {
        let pools = get("getOutcomePools", &[
            event_id_token(event_id), Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(0, 8))),
        ])?;
        if tok_u64(&pools, "publicBets")? != 1 {
            return Err("Ставки создателя недоступны в этой версии контракта.".into());
        }
    }
    let config = claims::map_fields(&get("eventConfigs", &[])?, "eventConfigs", event_id)?;
    let min = tok_u128(&config, "minBet")?;
    let max = tok_u128(&config, "maxBet")?;
    if min == 0 || (max != 0 && max < min) {
        return Err("Не удалось проверить лимиты ставки.".into());
    }
    if amount < min || (max != 0 && amount > max) {
        return Err("Сумма ставки вне лимитов события. Обновите карточку.".into());
    }
    let platform = tok_u8(&config, "platformPercent")?;
    let creator = tok_u8(&event, "creatorFeePercent")?;
    if u16::from(platform) + u16::from(creator) > 100 {
        return Err("Не удалось проверить комиссию пула.".into());
    }
    let pools = get("getOutcomePools", &[
        event_id_token(event_id), Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(outcome as u128, 8))),
    ])?;
    for pool in [tok_u128(&event, "totalPool")?, tok_u128(&event, "publicPool")?, tok_u128(&pools, "publicPool")?] {
        pool.checked_add(amount).ok_or("Ставка превышает допустимый размер пула.")?;
    }
    Ok(())
}

pub(super) fn validate_balance(amount: u128, balance: u128) -> Result<(), String> {
    if amount == 0 || amount > balance { return Err("Недостаточно токенов для этой ставки.".into()); }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const USER: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const CREATOR: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name: &str, n: u128, bits: usize) -> Token { Token::new(name, TokenValue::Uint(AbiUint::new(n, bits))) }
    fn boolean(name: &str, b: bool) -> Token { Token::new(name, TokenValue::Bool(b)) }
    fn fixture(token: u32, min: u128, max: u128) -> HashMap<&'static str, Vec<Token>> {
        [("events", vec![uint("status", 1, 8), uint("outcomeCount", 2, 8), make_addr_token("creator", CREATOR).unwrap(),
            make_addr_token("opponent", CREATOR).unwrap(), boolean("isPrivate", false), boolean("isPublished", true),
            uint("creatorFeePercent", 1, 8), uint("publicPool", 0, 128), uint("totalPool", 0, 128)]),
         ("eventConfigs", vec![uint("minBet", min, 128), uint("maxBet", max, 128), uint("platformPercent", 2, 8)]),
         ("getEventTimingV2", vec![uint("bettingDeadline", 200, 32)]),
         ("getOutcomePools", vec![uint("publicPool", 0, 128), uint("publicBets", 0, 64)]),
         ("getEventToken", vec![uint("value0", token as u128, 32)])].into_iter().collect()
    }
    fn run(data: &HashMap<&str, Vec<Token>>, wallet: &str, token: u32, amount: u128, now: u64) -> Result<(), String> {
        validate_from_snapshot(73, wallet, 1, amount, token, now, |name, _| {
            let values = data.get(name).ok_or("missing getter")?.clone();
            Ok(if ["events", "eventConfigs"].contains(&name) {
                vec![Token::new(name, TokenValue::Map(tvm_abi::ParamType::Uint(64), tvm_abi::ParamType::Tuple(vec![]),
                    [("73".into(), TokenValue::Tuple(values))].into_iter().collect()))]
            } else { values })
        })
    }
    fn set(data: &mut HashMap<&str, Vec<Token>>, getter: &str, t: Token) {
        let values = data.get_mut(getter).unwrap(); values.retain(|old| old.name != t.name); values.push(t);
    }
    #[test]
    fn all_currencies_preserve_one_unit_limit_boundaries_and_unlimited_max() {
        let min = 9_007_199_254_740_993;
        for token in [1, 2, 3] {
            let d = fixture(token, min, min + 1);
            assert!(run(&d, USER, token, min - 1, 199).is_err());
            assert!(run(&d, USER, token, min, 199).is_ok());
            assert!(run(&d, USER, token, min + 1, 199).is_ok());
            assert!(run(&d, USER, token, min + 2, 199).is_err());
            assert!(run(&fixture(token, 1, 0), USER, token, u128::MAX, 199).is_ok());
            assert!(run(&d, USER, token, min, 200).is_err());
        }
        assert!(validate_balance(min, min - 1).is_err());
        assert!(validate_balance(min, min).is_ok());
    }
    #[test]
    fn missing_limits_unknown_currency_changed_state_roles_and_pool_overflow_block_signing() {
        let base = fixture(3, 1, 0);
        for getter in ["events", "eventConfigs", "getEventTimingV2", "getEventToken", "getOutcomePools"] {
            let mut d = base.clone(); d.remove(getter); assert!(run(&d, USER, 3, 1, 100).is_err());
        }
        for (getter, t) in [("eventConfigs", uint("minBet", 0, 128)), ("eventConfigs", uint("platformPercent", 100, 8)),
            ("events", uint("status", 3, 8)), ("events", uint("publicPool", u128::MAX, 128)),
            ("getOutcomePools", uint("publicPool", u128::MAX, 128)), ("getEventToken", uint("value0", 4, 32))] {
            let mut d = base.clone(); set(&mut d, getter, t); assert!(run(&d, USER, 3, 1, 100).is_err());
        }
        assert!(run(&base, CREATOR, 3, 1, 100).is_err());
        let mut enabled = base.clone();
        set(&mut enabled, "getOutcomePools", uint("publicBets", 1, 64));
        assert!(run(&enabled, CREATOR, 3, 1, 100).is_ok());
        set(&mut enabled, "events", boolean("isPrivate", true));
        assert!(run(&enabled, CREATOR, 3, 1, 100).is_err());
        assert!(run(&base, USER, 2, 1, 100).is_err());
        let foreign = format!("{}::{}", "f".repeat(64), &USER[2..]);
        assert!(run(&base, &foreign, 3, 1, 100).is_err());
        let mut private = base; set(&mut private, "events", boolean("isPrivate", true));
        set(&mut private, "events", boolean("isPublished", false));
        assert!(run(&private, USER, 3, 1, 100).is_err());
    }
    #[test]
    fn market_formatting_never_rounds_a_positive_unit_to_zero_or_loses_large_digits() {
        assert_eq!(fmt_nano_token(1, 1), "0.000000001");
        assert_eq!(fmt_nano_token(1, 2), "0.000000001");
        assert_eq!(fmt_nano_token(1, 3), "0.000001");
        assert_eq!(fmt_nano_token(9_007_199_254_740_993, 3), "9007199254.740993");
        assert_eq!(fmt_nano_token(u128::MAX, 3), "340282366920938463463374607431768.211455");
        assert_eq!(fmt_nano_token(0, 1), "0");
    }
}
