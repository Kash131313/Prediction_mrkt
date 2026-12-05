#[derive(Debug, Serialize)]
pub struct PositionPage {
    pub wallet: String,
    pub sold: bool,
    pub positions: Vec<PositionData>,
    pub checked_ids: Vec<u64>,
    pub history_total: u64,
    pub scanned: u64,
    pub next_before: Option<u64>,
}

/// Walk the append-only userBetIds array backwards, bounded by the first count.
/// A later purchase appends an ID; it cannot shift already existing indices.
pub(super) fn positions_page(wallet: &str, sold: bool, before: Option<u64>, total: Option<u64>, limit: u8,
    get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PositionPage, String> {
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) { return Err("Invalid market wallet address".into()); }
    let user = make_addr_token("user", &canonical)?;
    if limit == 0 || limit > 50 || before.is_some() != total.is_some() {
        return Err("Invalid position page".into());
    }
    let mut reader = Reader::new(get);
    let current_total = tok_u64(&(reader.get)("getUserBetCount", &[user.clone()])?, "value0")?;
    // getUserBetIdAt accepts a uint32 index; never truncate a larger history.
    if current_total > u64::from(u32::MAX) { return Err("Position history exceeds uint32 index range".into()); }
    let history_total = total.unwrap_or(current_total);
    let end = before.unwrap_or(history_total);
    if history_total > current_total || end > history_total || (before.is_some() && end == 0) {
        return Err("POSITION_HISTORY_CHANGED".into());
    }
    let start = end.saturating_sub(u64::from(limit));
    let mut checked_ids = Vec::new();
    let mut seen = HashSet::new();
    let mut positions = Vec::new();
    for index in (start..end).rev() {
        let input = [user.clone(), Token::new("index", TokenValue::Uint(AbiUint::new(index as u128, 32)))];
        let id = tok_u64(&(reader.get)("getUserBetIdAt", &input)?, "value0")?;
        valid_id(id)?;
        if !seen.insert(id) { continue; }
        checked_ids.push(id);
        let tokens = reader.position_tokens(id)?;
        valid_id(tok_u64(&tokens, "eventId")?)?;
        let owned = creation_receipt::same_address(&tok_address(&tokens, "owner")?, &canonical);
        if owned != sold { positions.push(reader.position(id)?); }
    }
    Ok(PositionPage { wallet: canonical, sold, positions, checked_ids, history_total,
        scanned: history_total - start, next_before: (start > 0).then_some(start) })
}


