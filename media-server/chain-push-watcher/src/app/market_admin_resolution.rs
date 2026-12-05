//! Owner decisions are reviewed and checked against one fresh PM snapshot.
use super::*;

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

#[cfg(test)]
mod tests {
    use super::*;
    fn uint(name:&str,n:u128,bits:usize)->Token { Token::new(name,TokenValue::Uint(AbiUint::new(n,bits))) }
    fn getter(name:&str,status:u8,end:u32,token:u32,input:&[Token])->Result<Vec<Token>,String> {
        Ok(match name {
            "events" => vec![Token::new("events",TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("73".into(),TokenValue::Tuple(vec![uint("status",status.into(),8),uint("coolingEnd",end.into(),32),
                    uint("disputeExpiresAt",end.into(),32),uint("outcomeCount",2,8),uint("creatorDeposit",9_007_199_254_740_993,128),
                    uint("creatorPublicationDeposit",0,128),uint("opponentPublicationDeposit",0,128)]))].into_iter().collect()))],
            "getEventToken" => vec![uint("value0",token.into(),32)],
            "getOutcomePools" => vec![uint("privatePool",0,128),uint("publicPool",if tok_u8(input,"outcomeIndex")?==1 {1}else{0},128)],
            _ => return Err("Unexpected getter".into()),
        })
    }
    #[test]
    fn administrative_stages_respect_sync_before_decision_in_all_currencies() {
        for token in 1..=3 {
            for (status,end,now,ok) in [(3,100,99,true),(3,100,100,false),(4,100,100,true),(4,100,101,false),
                (7,0,10000,true),(3,0,99,false),(4,0,99,false),(1,100,99,false),(2,100,99,false),
                (5,100,99,false),(6,100,99,false),(0,100,99,false)] {
                let result=quote_from_snapshot(73,"1".repeat(64),now,|n,i|getter(n,status,end,token,i));
                assert_eq!(result.is_ok(),ok,"status {status} time {now} currency {token}");
                if let Ok(q)=result {assert_eq!(q.creator_deposit,"9007199254740993");assert_eq!(q.winning_pools,[true,false]);}
            }
        }
        assert!(quote_from_snapshot(73,"1".repeat(64),99,|n,i|getter(n,3,100,4,i)).is_err());
        assert!(quote_from_snapshot(73,"1".repeat(64),99,|_,_|Err("offline".into())).is_err());
    }
    #[test]
    fn missing_deposits_and_winner_pool_are_never_assumed_zero() {
        for missing in ["creatorDeposit","creatorPublicationDeposit","opponentPublicationDeposit","outcomeCount","coolingEnd","privatePool","publicPool"] {
            assert!(quote_from_snapshot(73,"1".repeat(64),99,|n,i|{
                let mut fields=getter(n,3,100,1,i)?;
                if n=="events" {
                    let TokenValue::Map(_,_,events)=&mut fields[0].value else {panic!()};
                    let TokenValue::Tuple(values)=events.get_mut("73").unwrap() else {panic!()};
                    values.retain(|t|t.name!=missing);
                } else { fields.retain(|t|t.name!=missing); }
                Ok(fields)
            }).is_err(),"missing {missing}");
        }
    }
    #[test]
    fn shared_decision_matrix_checks_deposits_freeze_sanctions_and_unicode_comments() {
        let cases:serde_json::Value=serde_json::from_str(include_str!("../../../../tests/fixtures/market-admin-decisions.json")).unwrap();
        for c in cases.as_array().unwrap() {
            let p:AdminResolvePayload=serde_json::from_value(c["payload"].clone()).unwrap();
            let mut q:AdminResolutionQuote=serde_json::from_value(c["quote"].clone()).unwrap();
            for token in 1..=3 {
                q.bet_token=token;
                assert_eq!(validate_payload(&p,&q).is_ok(),c["ok"].as_bool().unwrap(),"{} currency {token}",c["name"]);
            }
        }
    }
    #[test]
    fn current_owner_and_every_reviewed_condition_are_checked_before_signing() {
        let q=quote_from_snapshot(73,"1".repeat(64),99,|n,i|getter(n,3,100,1,i)).unwrap();
        assert!(validate_review(&q,&q,&"2".repeat(64)).is_err());
        for mutation in 0..7 {
            let mut current=q.clone();
            match mutation {0=>current.owner_pubkey="2".repeat(64),1=>current.end+=1,2=>current.status=7,
                3=>current.bet_token=2,4=>current.creator_deposit="0".into(),5=>current.creator_publication_deposit="1".into(),
                _=>current.winning_pools[1]=true}
            assert!(validate_review(&current,&q,&current.owner_pubkey).is_err());
        }
        assert!(validate_review(&q,&q,&q.owner_pubkey).is_ok());
    }
    #[test]
    fn sparse_dispute_pages_cover_every_valid_event_id_without_zero_or_gaps() {
        for next in [0,1,2,20,21,22,40,41,42,101] {
            let mut ids=Vec::new();
            for page in 0..10 {
                match dispute_scan_range(next,page) {
                    Some((range,more))=>{
                        assert_eq!(more,range.start>1);
                        ids.extend(range.rev());
                    }
                    None=>break,
                }
            }
            assert_eq!(ids,(1..next).rev().collect::<Vec<_>>(),"next {next}");
        }
        assert!(dispute_scan_range(10,u32::MAX).is_none());
    }
}
