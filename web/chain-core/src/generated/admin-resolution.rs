use super::*;
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminResolvePayload {
    pub event_id: u64,
    pub refund_all: bool,
    pub return_deposit: bool,
    pub confiscate_deposit: bool,
    pub publication_fault: u8,
    pub skip_rating_penalty: bool,
    pub rating_penalty: u32,
    pub pay_winners: bool,
    pub winner: u8,
    pub temp_ban_days: u32,
    pub emit_warning: bool,
    pub permanent_ban: bool,
    pub freeze_payouts: bool,
    pub comment: String,
}

pub(super) fn dispute_scan_range(next_id: u64, page: u32) -> Option<(std::ops::Range<u64>, bool)> {
    let skip = u64::from(page) * 20;
    if skip >= next_id.saturating_sub(1) { return None; }
    let end = next_id - skip;
    let start = end.saturating_sub(20).max(1);
    Some((start..end, start > 1))
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct AdminResolutionQuote {
    pub event_id: u64,
    pub owner_pubkey: String,
    pub status: u8,
    pub end: u32,
    pub bet_token: u32,
    pub creator_deposit: String,
    pub creator_publication_deposit: String,
    pub opponent_publication_deposit: String,
    pub winning_pools: [bool; 2],
}

pub(super) fn quote_from_snapshot(event_id: u64, owner_pubkey: String, now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<AdminResolutionQuote, String> {
    if event_id == 0 { return Err("Недопустимое событие.".into()); }
    let event = claims::map_fields(&get("events", &[])?, "events", event_id)?;
    let status = tok_u8(&event, "status")?;
    let end = match status {
        3 => tok_u32(&event, "coolingEnd")?,
        4 => tok_u32(&event, "disputeExpiresAt")?,
        7 => 0,
        _ => return Err("Решение доступно только при охлаждении, споре или заморозке. Обновите событие.".into()),
    };
    // _syncEvent runs before the administrative decision, including at cooling equality.
    if status == 3 && (end == 0 || now >= u64::from(end))
        || status == 4 && (end == 0 || now > u64::from(end)) {
        return Err("Срок административного решения истёк. Обновите событие; контракт применит завершение или возврат по сроку.".into());
    }
    if tok_u8(&event, "outcomeCount")? != 2 { return Err("Не удалось проверить исходы события.".into()); }
    let bet_token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?, "value0")?;
    token_id_str(bet_token)?;
    let mut winning_pools = [false; 2];
    for outcome in 1..=2 {
        let pools = get("getOutcomePools", &[event_id_token(event_id),
            Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(outcome as u128, 8)))])?;
        winning_pools[outcome - 1] = tok_u128(&pools, "privatePool")? > 0 || tok_u128(&pools, "publicPool")? > 0;
    }
    Ok(AdminResolutionQuote {event_id, owner_pubkey, status, end, bet_token,
        creator_deposit: tok_u128(&event, "creatorDeposit")?.to_string(),
        creator_publication_deposit: tok_u128(&event, "creatorPublicationDeposit")?.to_string(),
        opponent_publication_deposit: tok_u128(&event, "opponentPublicationDeposit")?.to_string(), winning_pools})
}

pub(super) fn validate_payload(p: &AdminResolvePayload, q: &AdminResolutionQuote) -> Result<(), String> {
    if p.event_id != q.event_id || p.refund_all && p.pay_winners || p.return_deposit && p.confiscate_deposit
        || p.publication_fault > 3 || p.skip_rating_penalty && p.rating_penalty > 0
        || p.temp_ban_days > 3650 || p.comment.chars().count() > 200
        || (p.temp_ban_days > 0 || p.permanent_ban) && p.comment.trim().is_empty()
        || !(p.refund_all || p.pay_winners || p.freeze_payouts) {
        return Err("Несовместимые параметры решения, срок бана или комментарий. Проверьте форму.".into());
    }
    if p.freeze_payouts {
        if p.refund_all || p.pay_winners || p.return_deposit || p.confiscate_deposit || p.publication_fault != 0
            || p.rating_penalty > 0 || p.temp_ban_days > 0 || p.emit_warning || p.permanent_ban {
            return Err("Заморозка применяется отдельно: выплаты, залоги и санкции вместе с ней не исполняются.".into());
        }
        return Ok(());
    }
    if q.creator_deposit != "0" && !(p.return_deposit || p.confiscate_deposit) {
        return Err("У события есть залог создателя: выберите возврат или конфискацию.".into());
    }
    if q.creator_publication_deposit == "0" && q.opponent_publication_deposit == "0" && p.publication_fault != 0 {
        return Err("Залогов публикации нет: выбор виновной стороны недоступен.".into());
    }
    if p.pay_winners && (!(1..=2).contains(&p.winner) || !q.winning_pools[usize::from(p.winner - 1)]) {
        return Err("Для выплаты выберите исход с существующими ставками.".into());
    }
    Ok(())
}

pub(super) fn validate_review(current: &AdminResolutionQuote, reviewed: &AdminResolutionQuote, pubkey: &str) -> Result<(), String> {
    if current.owner_pubkey != pubkey { return Err("Ключ не принадлежит текущему владельцу PM5.".into()); }
    if current != reviewed { return Err("Условия решения изменились. Откройте подтверждение заново.".into()); }
    Ok(())
}

