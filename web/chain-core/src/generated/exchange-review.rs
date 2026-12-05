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

