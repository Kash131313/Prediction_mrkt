//! Ownership views derived from one PM account snapshot. Historical arrays may
//! contain the same position more than once after a sale and later repurchase.
use super::*;

fn wallet_address(wallet: &str) -> Result<String, String> {
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) {
        return Err("Invalid market wallet address".into());
    }
    make_addr_token("user", &canonical)?;
    Ok(canonical)
}

fn history_ids(
    wallet: &str,
    event_id: Option<u64>,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<u64>, String> {
    if event_id == Some(0) { return Err("Invalid market event".into()); }
    let user = make_addr_token("user", wallet)?;
    let mut input = Vec::new();
    if let Some(id) = event_id { input.push(event_id_token(id)); }
    input.push(user.clone());
    let (count_name, item_name) = if event_id.is_some() {
        ("getUserEventBetCount", "getUserEventBetIdAt")
    } else { ("getUserBetCount", "getUserBetIdAt") };
    let count = tok_u64(&get(count_name, &input)?, "value0")?;
    if count > 10_000 { return Err("Position history exceeds the current view limit".into()); }
    let mut seen = HashSet::new();
    let mut ids = Vec::new();
    for index in 0..count {
        let mut item_input = input.clone();
        item_input.push(Token::new("index", TokenValue::Uint(AbiUint::new(index as u128, 32))));
        let id = tok_u64(&get(item_name, &item_input)?, "value0")?;
        if id == 0 { return Err("Invalid position history entry".into()); }
        if seen.insert(id) { ids.push(id); }
    }
    Ok(ids)
}

pub(super) fn stake_from_snapshot(
    event_id: u64, wallet: &str, outcome: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<(u128, u32), String> {
    if event_id == 0 || outcome == 0 { return Err("Invalid market position selection".into()); }
    let wallet = wallet_address(wallet)?;
    let ids = history_ids(&wallet, Some(event_id), &mut get)?;
    let mut total = 0u128;
    for id in ids {
        let position = get("getPosition", &[Token::new("betId", TokenValue::Uint(AbiUint::new(id as u128, 64)))])?;
        if tok_u64(&position, "eventId")? != event_id { return Err("Position belongs to another event".into()); }
        if creation_receipt::same_address(&tok_address(&position, "owner")?, &wallet)
            && tok_u8(&position, "outcome")? == outcome {
            total = total.checked_add(tok_u128(&position, "amount")?)
                .ok_or("Position stake total exceeds uint128")?;
        }
    }
    let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?, "value0")?;
    token_id_str(token)?;
    Ok((total, token))
}

pub(super) fn position_ids_from_snapshot(
    wallet: &str, mine: bool,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<u64>, String> {
    let wallet = wallet_address(wallet)?;
    let ids = history_ids(&wallet, None, &mut get)?;
    let mut selected = Vec::new();
    for id in ids {
        let position = get("getPosition", &[Token::new("betId", TokenValue::Uint(AbiUint::new(id as u128, 64)))])?;
        if tok_u64(&position, "eventId")? == 0 { return Err("Invalid position event".into()); }
        if creation_receipt::same_address(&tok_address(&position, "owner")?, &wallet) == mine {
            selected.push(id);
        }
    }
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const B: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name: &str, value: u128, bits: usize) -> Token {
        Token::new(name, TokenValue::Uint(AbiUint::new(value, bits)))
    }
    fn position(owner: &str, amount: u128) -> Vec<Token> {
        vec![uint("eventId", 73, 64), make_addr_token("owner", owner).unwrap(),
            uint("outcome", 1, 8), uint("amount", amount, 128)]
    }
    fn get<'a>(history: &'a [u64], positions: &'a HashMap<u64, Vec<Token>>) -> impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String> + 'a {
        move |name, input| Ok(match name {
            "getUserBetCount" | "getUserEventBetCount" => vec![uint("value0", history.len() as u128, 64)],
            "getUserBetIdAt" | "getUserEventBetIdAt" => vec![uint("value0", history[tok_u64(input, "index")? as usize] as u128, 64)],
            "getPosition" => positions.get(&tok_u64(input, "betId")?).ok_or("Missing position")?.clone(),
            "getEventToken" => vec![uint("value0", 3, 32)],
            _ => return Err(format!("Unexpected getter {name}")),
        })
    }
    #[test]
    fn sale_and_repurchase_change_only_current_owner_rights_without_counting_history_twice() {
        let mut positions = [(101, position(A, 9)), (202, position(B, 7))].into_iter().collect::<HashMap<_, _>>();
        let old_owner_history = [101, 202, 101]; // 101 was sold and bought back.
        assert_eq!(position_ids_from_snapshot(A, true, get(&old_owner_history, &positions)).unwrap(), vec![101]);
        assert_eq!(position_ids_from_snapshot(A, false, get(&old_owner_history, &positions)).unwrap(), vec![202]);
        assert_eq!(stake_from_snapshot(73, A, 1, get(&old_owner_history, &positions)).unwrap(), (9, 3));
        positions.insert(101, position(B, 9));
        assert!(position_ids_from_snapshot(A, true, get(&old_owner_history, &positions)).unwrap().is_empty());
        assert_eq!(position_ids_from_snapshot(A, false, get(&old_owner_history, &positions)).unwrap(), vec![101, 202]);
        assert_eq!(stake_from_snapshot(73, A, 1, get(&old_owner_history, &positions)).unwrap(), (0, 3));
        let buyer_history = [202, 101, 101];
        assert_eq!(position_ids_from_snapshot(B, true, get(&buyer_history, &positions)).unwrap(), vec![202, 101]);
        assert_eq!(stake_from_snapshot(73, B, 1, get(&buyer_history, &positions)).unwrap(), (16, 3));
    }
    #[test]
    fn ownership_rejects_foreign_dapp_missing_fields_and_overflow() {
        let positions = [(101, position(A, u128::MAX)), (202, position(A, 1))].into_iter().collect::<HashMap<_, _>>();
        let foreign = format!("{}::{}", "f".repeat(64), &A[2..]);
        assert!(position_ids_from_snapshot(&foreign, true, |_, _| panic!("must not read")).is_err());
        assert!(stake_from_snapshot(73, A, 1, get(&[101, 202], &positions)).is_err());
        let mut missing = positions.clone(); missing.get_mut(&101).unwrap().retain(|token| token.name != "owner");
        assert!(position_ids_from_snapshot(A, true, get(&[101], &missing)).is_err());
        assert!(stake_from_snapshot(73, A, 1, get(&[101], &missing)).is_err());
    }
}
