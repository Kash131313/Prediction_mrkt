// Exact token payment and a separate conservative native reserve, before signing.
use super::{token_id_str, MIN_VMSHELL_FOR_CREATE_EVENT_NANO};

pub(super) fn from_balance(
    balance: Option<&tvm_block::CurrencyCollection>, token: Option<u32>, amount: u128,
) -> Result<(), String> {
    let balance = balance.ok_or("Баланс кошелька недоступен")?;
    let available = if amount > 0 {
        let token = token.ok_or("Валюта оплаты недоступна")?;
        crate::blockchain::ecc_balances_nano(balance)?.get(&token).copied()
    } else { None };
    validate(token, amount, available, balance.grams.as_u128())
}

pub(super) fn validate(
    token: Option<u32>, amount: u128, available: Option<u128>, native: u128,
) -> Result<(), String> {
    if let Some(token) = token { token_id_str(token)?; }
    if amount > 0 {
        token.ok_or("Валюта оплаты недоступна")?;
        let balance = available.ok_or("Точный баланс валюты недоступен. Обновите кошелёк.")?;
        if amount > balance { return Err("Недостаточно токенов для оплаты действия.".into()); }
    }
    // This reserve is not a fee estimate; attached gas remains unchanged.
    if native < MIN_VMSHELL_FOR_CREATE_EVENT_NANO {
        return Err("Временно недоступен технический резерв сети. Попробуйте позже.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn zero_token_balance_does_not_prevent_payout_or_other_network_only_actions() {
        let balance = tvm_block::CurrencyCollection::with_grams(10_000_000);
        assert!(from_balance(Some(&balance), None, 0).is_ok());
        assert!(from_balance(Some(&balance), Some(3), 1).is_err());
        assert!(from_balance(None, None, 0).is_err());
    }
    #[test]
    fn a_new_snapshot_with_depleted_reserve_blocks_the_next_batch_or_stake() {
        let mut balance = tvm_block::CurrencyCollection::with_grams(10_000_000);
        balance.set_other(3, 9_007_199_254_740_993).unwrap();
        assert!(from_balance(Some(&balance), Some(3), 9_007_199_254_740_993).is_ok());
        balance.set_grams(9_999_999).unwrap();
        assert!(from_balance(Some(&balance), Some(3), 9_007_199_254_740_993).is_err());
        assert!(from_balance(Some(&balance), None, 0).is_err());
    }
    #[test]
    fn network_only_actions_do_not_parse_an_unusable_extra_currency_map() {
        let mut balance = tvm_block::CurrencyCollection::with_grams(10_000_000);
        balance.set_other_ex(1, &tvm_block::VarUInteger32::from_two_u128(1, 0).unwrap()).unwrap();
        assert!(from_balance(Some(&balance), None, 0).is_ok());
        assert!(from_balance(Some(&balance), Some(1), 1).is_err());
        balance.set_grams(0).unwrap();
        assert!(from_balance(Some(&balance), None, 0).is_err());
    }
    #[test]
    fn exact_payment_boundary_for_every_currency_including_u128_maximum() {
        for token in 1..=3 {
            for amount in [1, 9_007_199_254_740_993, u128::MAX] {
                assert!(validate(Some(token), amount, Some(amount), 10_000_000).is_ok());
                assert!(validate(Some(token), amount, Some(amount-1), 10_000_000).is_err());
            }
        }
    }
    #[test]
    fn unknown_balances_and_unsupported_payment_currency_fail_closed() {
        assert!(validate(Some(3), 1, None, 10_000_000).is_err());
        assert!(validate(None, 1, Some(1), 10_000_000).is_err());
        assert!(validate(Some(4), 0, None, 10_000_000).is_err());
    }
    #[test]
    fn free_actions_need_no_stake_token_balance() {
        for token in [None, Some(1), Some(2), Some(3)] {
            assert!(validate(token, 0, None, 10_000_000).is_ok());
            assert!(validate(token, 0, Some(0), 10_000_000).is_ok());
        }
    }
    #[test]
    fn native_reserve_is_required_independently_of_token_payment() {
        assert!(validate(Some(3), 1, Some(1), 9_999_999).is_err());
        assert!(validate(None, 0, None, 9_999_999).is_err());
        assert!(validate(None, 0, None, 10_000_000).is_ok());
    }
}
