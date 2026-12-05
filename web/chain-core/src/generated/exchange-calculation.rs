fn calculate(address:String,from:&str,to:&str,n:u128,cfg:Vec<Token>,avail:Vec<Token>,paused:bool,value:u128,b:Balances,now:u64,fee:impl FnOnce(tvm_types::Cell)->Result<u128,String>)->Result<Preview,String>{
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

 let (_,from_id,to_id,_)=intent(&address,from,to,"1")?;
 let payload=crate::exchange::build_exchange_payload(from_id,to_id,n,units(&out)?,parse_address(&address)?)?;
 let pn_fee=fee(payload)?;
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
        expires_at: now + transfer::REVIEW_SECONDS,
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
