//! Acceptance and disputes use one fresh PM snapshot and exact wallet funds.
use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvitationQuote {
    pub event_id: u64,
    pub wallet: String,
    pub amount: String,
    pub bet_token: u32,
    pub outcome_index: u8,
    pub outcome_name: String,
    pub platform_percent: u8,
    pub betting_deadline: u32,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DisputeQuote {
    pub event_id: u64,
    pub wallet: String,
    pub private_result: bool,
    pub winner: u8,
    pub outcome_name: String,
    pub end: u32,
}
fn canonical_wallet(wallet: &str) -> Result<String, String> {
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) {
        return Err("Не удалось проверить кошелёк.".into());
    }
    make_addr_token("user", &canonical)?;
    Ok(canonical)
}
fn outcome_name(
    id: u64,
    outcome: u8,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<String, String> {
    let name = tok_string(
        &get(
            "getOutcomeName",
            &[
                event_id_token(id),
                Token::new(
                    "outcomeIndex",
                    TokenValue::Uint(AbiUint::new(outcome as u128, 8)),
                ),
            ],
        )?,
        "value0",
    )?;
    if name.is_empty() {
        return Err("Не удалось проверить название исхода.".into());
    }
    Ok(name)
}
pub(super) fn invitation_from_snapshot(
    id: u64,
    wallet: &str,
    now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<InvitationQuote, String> {
    if id == 0 {
        return Err("Недопустимое приглашение.".into());
    }
    let wallet = canonical_wallet(wallet)?;
    let event = claims::map_fields(&get("events", &[])?, "events", id)?;
    let deadline = tok_u32(
        &get("getEventTimingV2", &[event_id_token(id)])?,
        "bettingDeadline",
    )?;
    let creator = tok_address(&event, "creator")?;
    if !tok_bool(&event, "isPrivate")?
        || tok_bool(&event, "inviteAccepted")?
        || tok_bool(&event, "isPublished")?
        || tok_u8(&event, "status")? != 2
        || !creation_receipt::same_address(&tok_address(&event, "opponent")?, &wallet)
        || creation_receipt::same_address(&creator, &wallet)
        || deadline == 0
        || now >= u64::from(deadline)
    {
        return Err("Приглашение недоступно, истекло или адресовано другому кошельку.".into());
    }
    let amount = tok_u128(&event, "privatePool")?;
    let outcome = tok_u8(&event, "opponentOutcome")?;
    if amount == 0
        || tok_u8(&event, "outcomeCount")? != 2
        || ![1, 2].contains(&outcome)
        || tok_u8(&event, "creatorOutcome")? != 3 - outcome
    {
        return Err("Не удалось проверить ставку или исход приглашения.".into());
    }
    let token = tok_u32(&get("getEventToken", &[event_id_token(id)])?, "value0")?;
    token_id_str(token)?;
    let pools = get(
        "getOutcomePools",
        &[
            event_id_token(id),
            Token::new(
                "outcomeIndex",
                TokenValue::Uint(AbiUint::new(outcome as u128, 8)),
            ),
        ],
    )?;
    for pool in [
        amount,
        tok_u128(&event, "totalPool")?,
        tok_u128(&pools, "privatePool")?,
    ] {
        pool.checked_add(amount)
            .ok_or("Принятие пари превышает допустимый размер пула.")?;
    }
    let config = claims::map_fields(&get("eventConfigs", &[])?, "eventConfigs", id)?;
    let platform_percent = tok_u8(&config, "platformPercent")?;
    if platform_percent > 100 {
        return Err("Не удалось проверить комиссию частного пула.".into());
    }
    Ok(InvitationQuote {
        event_id: id,
        wallet,
        amount: amount.to_string(),
        bet_token: token,
        outcome_index: outcome,
        outcome_name: outcome_name(id, outcome, &mut get)?,
        platform_percent,
        betting_deadline: deadline,
    })
}
pub(super) fn dispute_from_snapshot(
    id: u64,
    wallet: &str,
    private_result: bool,
    now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<DisputeQuote, String> {
    if id == 0 {
        return Err("Недопустимое событие.".into());
    }
    let wallet = canonical_wallet(wallet)?;
    let event = claims::map_fields(&get("events", &[])?, "events", id)?;
    let (winner, end) = if private_result {
        let creator = tok_address(&event, "creator")?;
        let opponent = tok_address(&event, "opponent")?;
        let proposer = tok_address(&event, "privateResultProposer")?;
        let end = tok_u32(&event, "resolveBy")?;
        if !tok_bool(&event, "isPrivate")?
            || !tok_bool(&event, "inviteAccepted")?
            || tok_u8(&event, "status")? != 1
            || (!creation_receipt::same_address(&creator, &wallet)
                && !creation_receipt::same_address(&opponent, &wallet))
            || (!creation_receipt::same_address(&proposer, &creator)
                && !creation_receipt::same_address(&proposer, &opponent))
            || creation_receipt::same_address(&proposer, &wallet)
            || end == 0
            || now > u64::from(end)
        {
            return Err("Оспорить предложение может другая сторона открытого пари до конца срока результата.".into());
        }
        (tok_u8(&event, "pendingWinner")?, end)
    } else {
        let end = tok_u32(&event, "coolingEnd")?;
        let private = tok_bool(&event, "isPrivate")?;
        if !private && creation_receipt::same_address(&tok_address(&event, "creator")?, &wallet) {
            return Err("Создатель не может оспорить свой результат.".into());
        }
        if tok_u8(&event, "status")? != 3
            || (private && !tok_bool(&event, "isPublished")?)
            || end == 0
            || now >= u64::from(end)
        {
            return Err("Срок открытия спора завершён или событие недоступно.".into());
        }
        // PM5 checks the current ownership index, not a historical participation flag.
        let tokens = get("ownedPositionCount", &[])?;
        let map = tokens
            .iter()
            .find(|t| t.name == "ownedPositionCount")
            .ok_or("Нет данных о правах на позицию")?;
        let TokenValue::Map(_, _, events) = &map.value else {
            return Err("Неверные данные о правах на позицию".into());
        };
        let owned = match events.get(&id.to_string()) {
            None => false,
            Some(TokenValue::Map(_, _, owners)) => match owners
                .iter()
                .find(|(owner, _)| creation_receipt::same_address(owner, &wallet))
                .map(|(_, count)| count)
            {
                None => false,
                Some(TokenValue::Uint(n)) => n.number.to_u64().ok_or("Неверное число позиций")? > 0,
                _ => return Err("Неверное число позиций".into()),
            },
            _ => return Err("Неверные данные о правах на позицию".into()),
        };
        if !owned {
            return Err("Для открытия спора нужна текущая позиция в событии.".into());
        }
        (tok_u8(&event, "winner")?, end)
    };
    if tok_u8(&event, "outcomeCount")? != 2 || ![1, 2].contains(&winner) {
        return Err("Не удалось проверить оспариваемый исход.".into());
    }
    Ok(DisputeQuote {
        event_id: id,
        wallet,
        private_result,
        winner,
        end,
        outcome_name: outcome_name(id, winner, &mut get)?,
    })
}

pub(super) fn validate_review<T: PartialEq>(current: &T, reviewed: &T) -> Result<(), String> {
    if current != reviewed {
        return Err("Условия изменились. Откройте подтверждение заново.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const CREATOR: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const OPPONENT: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name: &str, n: u128, bits: usize) -> Token {
        Token::new(name, TokenValue::Uint(AbiUint::new(n, bits)))
    }
    fn boolean(name: &str, b: bool) -> Token {
        Token::new(name, TokenValue::Bool(b))
    }
    fn event() -> Vec<Token> {
        vec![
            make_addr_token("creator", CREATOR).unwrap(),
            make_addr_token("opponent", OPPONENT).unwrap(),
            boolean("isPrivate", true),
            boolean("inviteAccepted", false),
            boolean("isPublished", false),
            uint("status", 2, 8),
            uint("privatePool", 9_007_199_254_740_993, 128),
            uint("totalPool", 9_007_199_254_740_993, 128),
            uint("outcomeCount", 2, 8),
            uint("creatorOutcome", 1, 8),
            uint("opponentOutcome", 2, 8),
            uint("winner", 1, 8),
            uint("pendingWinner", 2, 8),
            uint("coolingEnd", 200, 32),
            uint("resolveBy", 300, 32),
            make_addr_token("privateResultProposer", CREATOR).unwrap(),
        ]
    }
    fn set(fields: &mut Vec<Token>, t: Token) {
        fields.retain(|f| f.name != t.name);
        fields.push(t);
    }
    fn getter(name: &str, fields: &[Token], token: u128, count: u128) -> Vec<Token> {
        match name {
            "events" | "eventConfigs" => vec![Token::new(
                name,
                TokenValue::Map(
                    tvm_abi::ParamType::Uint(64),
                    tvm_abi::ParamType::Tuple(vec![]),
                    [(
                        "73".into(),
                        TokenValue::Tuple(if name == "events" {
                            fields.to_vec()
                        } else {
                            vec![uint("platformPercent", 7, 8)]
                        }),
                    )]
                    .into_iter()
                    .collect(),
                ),
            )],
            "getEventToken" => vec![uint("value0", token, 32)],
            "getEventTimingV2" => vec![uint("bettingDeadline", 200, 32)],
            "getOutcomePools" => vec![uint("privatePool", 0, 128)],
            "getOutcomeName" => vec![Token::new(
                "value0",
                TokenValue::String("Fresh outcome".into()),
            )],
            "ownedPositionCount" => vec![Token::new(
                name,
                TokenValue::Map(
                    tvm_abi::ParamType::Uint(64),
                    tvm_abi::ParamType::Map(
                        Box::new(tvm_abi::ParamType::Address),
                        Box::new(tvm_abi::ParamType::Uint(64)),
                    ),
                    [(
                        "73".into(),
                        TokenValue::Map(
                            tvm_abi::ParamType::Address,
                            tvm_abi::ParamType::Uint(64),
                            [(OPPONENT.into(), TokenValue::Uint(AbiUint::new(count, 64)))]
                                .into_iter()
                                .collect(),
                        ),
                    )]
                    .into_iter()
                    .collect(),
                ),
            )],
            _ => panic!("unexpected getter {name}"),
        }
    }
    fn invitation(
        fields: &[Token],
        token: u128,
        now: u64,
        wallet: &str,
    ) -> Result<InvitationQuote, String> {
        invitation_from_snapshot(73, wallet, now, |name, _| {
            Ok(getter(name, fields, token, 0))
        })
    }
    #[test]
    fn invitation_keeps_exact_equal_stake_and_has_no_second_creation_fee_or_current_minimum() {
        for token in [1, 2, 3] {
            let quote = invitation(&event(), token, 199, OPPONENT).unwrap();
            assert_eq!(quote.amount, "9007199254740993");
            assert_eq!(quote.outcome_index, 2);
            assert_eq!(quote.outcome_name, "Fresh outcome");
            assert_eq!(quote.platform_percent, 7);
            let mut fields = event();
            set(&mut fields, uint("privatePool", 1, 128));
            set(&mut fields, uint("totalPool", 1, 128));
            assert_eq!(
                invitation(&fields, token, 199, OPPONENT).unwrap().amount,
                "1"
            );
        }
    }
    #[test]
    fn invitation_rejects_unknown_fields_changed_roles_states_currency_and_pool_overflow() {
        let base = event();
        for name in [
            "isPrivate",
            "inviteAccepted",
            "isPublished",
            "status",
            "creator",
            "opponent",
            "privatePool",
            "totalPool",
            "outcomeCount",
            "creatorOutcome",
            "opponentOutcome",
        ] {
            let mut fields = base.clone();
            fields.retain(|t| t.name != name);
            assert!(invitation(&fields, 3, 100, OPPONENT).is_err(), "{name}");
        }
        for t in [
            boolean("inviteAccepted", true),
            boolean("isPrivate", false),
            boolean("isPublished", true),
            uint("status", 1, 8),
            uint("privatePool", 0, 128),
            uint("privatePool", u128::MAX / 2 + 1, 128),
            uint("totalPool", u128::MAX, 128),
            uint("opponentOutcome", 3, 8),
            uint("creatorOutcome", 2, 8),
        ] {
            let mut fields = base.clone();
            set(&mut fields, t);
            assert!(invitation(&fields, 3, 100, OPPONENT).is_err());
        }
        for now in [200, 201] {
            assert!(invitation(&base, 3, now, OPPONENT).is_err());
        }
        for token in [0, 4] {
            assert!(invitation(&base, token, 100, OPPONENT).is_err());
        }
        assert!(invitation(&base, 3, 100, CREATOR).is_err());
        assert!(invitation_from_snapshot(73, OPPONENT, 100, |_, _| Err("offline".into())).is_err());
    }
    #[test]
    fn reviewed_invitation_is_bound_to_wallet_outcome_fee_and_deadline_even_with_same_payment() {
        let old = invitation(&event(), 3, 100, OPPONENT).unwrap();
        for mutation in 0..5 {
            let mut current = old.clone();
            match mutation {
                0 => current.wallet = CREATOR.into(),
                1 => current.outcome_index = 1,
                2 => current.platform_percent = 8,
                3 => current.betting_deadline = 201,
                _ => current.outcome_name = "Changed".into(),
            }
            assert!(validate_review(&current, &old).is_err());
        }
        assert!(validate_review(&old, &old).is_ok());
    }
    #[test]
    fn public_dispute_uses_current_owned_position_count_and_exclusive_cooling_boundary() {
        let mut fields = event();
        set(&mut fields, boolean("isPrivate", false));
        set(&mut fields, uint("status", 3, 8));
        let run = |count, now| {
            dispute_from_snapshot(73, OPPONENT, false, now, |name, _| {
                Ok(getter(name, &fields, 3, count))
            })
        };
        assert!(run(1, 199).is_ok());
        assert!(run(0, 199).is_err()); // sold historical position
        assert!(run(1, 200).is_err());
        assert!(run(1, 201).is_err());
        let mut private = fields.clone();
        set(&mut private, boolean("isPrivate", true));
        assert!(
            dispute_from_snapshot(73, OPPONENT, false, 199, |name, _| Ok(getter(
                name, &private, 3, 1
            )))
            .is_err()
        );
        set(&mut private, boolean("isPublished", true));
        assert!(
            dispute_from_snapshot(73, OPPONENT, false, 199, |name, _| Ok(getter(
                name, &private, 3, 1
            )))
            .is_ok()
        );
    }
    #[test]
    fn private_dispute_requires_other_participant_open_proposal_and_inclusive_resolution_boundary()
    {
        let mut fields = event();
        set(&mut fields, boolean("inviteAccepted", true));
        set(&mut fields, uint("status", 1, 8));
        for now in [299, 300] {
            assert!(
                dispute_from_snapshot(73, OPPONENT, true, now, |name, _| Ok(getter(
                    name, &fields, 3, 0
                )))
                .is_ok()
            );
        }
        assert!(
            dispute_from_snapshot(73, OPPONENT, true, 301, |name, _| Ok(getter(
                name, &fields, 3, 0
            )))
            .is_err()
        );
        for wallet in [CREATOR, PM_ADDRESS] {
            assert!(
                dispute_from_snapshot(73, wallet, true, 299, |name, _| Ok(getter(
                    name, &fields, 3, 0
                )))
                .is_err()
            );
        }
        for t in [
            uint("pendingWinner", 255, 8),
            uint("status", 3, 8),
            boolean("inviteAccepted", false),
            make_addr_token("privateResultProposer", PM_ADDRESS).unwrap(),
        ] {
            let mut changed = fields.clone();
            set(&mut changed, t);
            assert!(
                dispute_from_snapshot(73, OPPONENT, true, 299, |name, _| Ok(getter(
                    name, &changed, 3, 0
                )))
                .is_err()
            );
        }
    }
    #[test]
    fn disputes_block_missing_ownership_or_result_and_changed_review_before_signing() {
        let mut fields = event();
        set(&mut fields, boolean("isPrivate", false));
        set(&mut fields, uint("status", 3, 8));
        for missing in ["events", "ownedPositionCount", "getOutcomeName"] {
            assert!(dispute_from_snapshot(
                73,
                OPPONENT,
                false,
                199,
                |name, _| if name == missing {
                    Err("missing".into())
                } else {
                    Ok(getter(name, &fields, 3, 1))
                }
            )
            .is_err());
        }
        let old = dispute_from_snapshot(73, OPPONENT, false, 199, |name, _| {
            Ok(getter(name, &fields, 3, 1))
        })
        .unwrap();
        let mut changed = old.clone();
        changed.winner = 2;
        assert!(validate_review(&changed, &old).is_err());
        changed = old.clone();
        changed.private_result = true;
        assert!(validate_review(&changed, &old).is_err());
        let foreign = format!("{}::{}", "f".repeat(64), &OPPONENT[2..]);
        assert!(
            dispute_from_snapshot(73, &foreign, false, 199, |_, _| panic!("foreign wallet"))
                .is_err()
        );
    }
    #[test]
    fn published_private_creator_can_dispute_while_currently_owning_a_position() {
        let mut fields = event();
        set(&mut fields, boolean("isPublished", true));
        set(&mut fields, uint("status", 3, 8));
        let result = dispute_from_snapshot(73, CREATOR, false, 199, |name, _| {
            let mut data = getter(name, &fields, 3, 1);
            if name == "ownedPositionCount" {
                let TokenValue::Map(_, _, events) = &mut data[0].value else {
                    panic!()
                };
                let TokenValue::Map(_, _, owners) = events.get_mut("73").unwrap() else {
                    panic!()
                };
                let count = owners.remove(OPPONENT).unwrap();
                owners.insert(CREATOR.into(), count);
            }
            Ok(data)
        });
        assert!(result.is_ok());
    }
    #[test]
    fn invitation_fails_closed_when_fresh_pool_currency_fee_name_or_deadline_cannot_be_read() {
        for missing in [
            "events",
            "getEventToken",
            "getEventTimingV2",
            "getOutcomePools",
            "eventConfigs",
            "getOutcomeName",
        ] {
            assert!(
                invitation_from_snapshot(73, OPPONENT, 199, |name, _| if name == missing {
                    Err("missing".into())
                } else {
                    Ok(getter(name, &event(), 3, 0))
                })
                .is_err()
            );
        }
        assert!(
            invitation_from_snapshot(0, OPPONENT, 199, |_, _| panic!("invalid event")).is_err()
        );
    }
}
