//! Complete administrative counts from one immutable PM5 account, never guessed zeroes.
use super::*;

fn map<'a>(tokens: &'a [Token], name: &str) -> Result<&'a std::collections::BTreeMap<String,TokenValue>,String> {
    match &tokens.iter().find(|t|t.name == name).ok_or("Missing administrative map")?.value {
        TokenValue::Map(_,_,entries) => Ok(entries),
        _ => Err("Invalid administrative map".into()),
    }
}

pub(super) fn stats(mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>,String>) -> Result<PlatformStats,String> {
    let total_events = tok_u64(&get("getTotalEvents",&[])?,"value0")?;
    if total_events > 9_007_199_254_740_991 { return Err("Event count exceeds display range".into()); }
    let event_tokens = get("events",&[])?;
    let events = map(&event_tokens,"events")?;
    if events.len() as u64 != total_events { return Err("Incomplete event registry".into()); }
    let mut disputed_count = 0;
    // Exact map membership avoids gaps, aliases and duplicate numerical IDs.
    for id in 1..=total_events {
        let Some(TokenValue::Tuple(fields)) = events.get(&id.to_string()) else {return Err("Missing event record".into());};
        let status = tok_u8(fields,"status")?;
        if !(1..=7).contains(&status) { return Err("Invalid event status".into()); }
        if status == 4 { disputed_count += 1; }
    }
    let creator_tokens = get("creatorStats",&[])?;
    let creators = map(&creator_tokens,"creatorStats")?;
    if creators.values().any(|v| !matches!(v,TokenValue::Tuple(_))) { return Err("Invalid creator profile".into()); }
    let wallet_tokens = get("walletNamesByAddress",&[])?;
    let wallets = map(&wallet_tokens,"walletNamesByAddress")?;
    if wallets.values().any(|v| !matches!(v,TokenValue::String(name) if !name.trim().is_empty())) { return Err("Invalid wallet-name record".into()); }
    Ok(PlatformStats {total_events,disputed_count,pn_count:creators.len() as u64,wallet_count:wallets.len() as u64})
}

#[cfg(test)]
mod tests {
    use super::*;
    fn uint(name:&str,n:u64) -> Token {Token::new(name,TokenValue::Uint(AbiUint::new(n as u128,64)))}
    fn fixture(name:&str,_:&[Token])->Result<Vec<Token>,String> {
        Ok(match name {
            "getTotalEvents" => vec![uint("value0",45)],
            "events" => vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                (1..=45).map(|id|(id.to_string(),TokenValue::Tuple(vec![uint("status",if id<=21 {4}else{1})]))).collect()))],
            "creatorStats" => vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Address,tvm_abi::ParamType::Tuple(vec![]),
                [("0:1".into(),TokenValue::Tuple(vec![]))].into_iter().collect()))],
            "walletNamesByAddress" => vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Address,tvm_abi::ParamType::String,
                [("0:1".into(),TokenValue::String("Alice".into())),("0:2".into(),TokenValue::String("Bob".into()))].into_iter().collect()))],
            _ => return Err("Unexpected getter".into()),
        })
    }
    #[test]
    fn counts_disputes_outside_the_newest_page_and_preserves_other_counts() {
        let s=stats(fixture).unwrap();assert_eq!((s.total_events,s.disputed_count,s.pn_count,s.wallet_count),(45,21,1,2));
    }
    #[test]
    fn every_failed_or_missing_registry_is_an_error_not_a_zero() {
        for missing in ["getTotalEvents","events","creatorStats","walletNamesByAddress"] {
            assert!(stats(|name,input|if name==missing {Err("offline".into())}else{fixture(name,input)}).is_err());
            assert!(stats(|name,input|if name==missing {Ok(vec![])}else{fixture(name,input)}).is_err());
        }
    }
    #[test]
    fn gaps_aliases_invalid_status_and_wallet_names_fail_the_whole_snapshot() {
        for broken in 0..5 {
            assert!(stats(|name,input| {
                let mut tokens=fixture(name,input)?;
                if name=="events" {if let TokenValue::Map(_,_,map)=&mut tokens[0].value {
                    match broken {0=>{map.remove("1");},1=>{let v=map.remove("1").unwrap();map.insert("01".into(),v);},
                        2=>{map.insert("1".into(),TokenValue::Tuple(vec![uint("status",0)]));},_=>{}}
                }}
                if name=="walletNamesByAddress" && broken>=3 {if let TokenValue::Map(_,_,map)=&mut tokens[0].value {
                    map.insert("0:1".into(),if broken==3 {TokenValue::String(" ".into())}else{TokenValue::Bool(false)});
                }}
                Ok(tokens)
            }).is_err());
        }
    }
    #[test]
    fn an_empty_complete_snapshot_is_zero_and_unsafe_counts_fail() {
        let s=stats(|name,input| {
            let mut tokens=fixture(name,input)?;
            if name=="getTotalEvents" {return Ok(vec![uint("value0",0)]);}
            if let TokenValue::Map(_,_,map)=&mut tokens[0].value {map.clear();}
            Ok(tokens)
        }).unwrap();assert_eq!((s.total_events,s.disputed_count,s.pn_count,s.wallet_count),(0,0,0,0));
        assert!(stats(|_,_|Ok(vec![uint("value0",9_007_199_254_740_992)])).is_err());
    }
}
