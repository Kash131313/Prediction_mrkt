//! Bounded history batches from one immutable account; strict legacy compatibility.
use super::*;
use catalog::PersonalPosition;


pub(super) const MAX_INDEX: u64 = 100_000;
const MAX_LEGACY_POSITIONS: u64 = 10_000;
// Only the verified legacy bytecode may request compatibility mode. PM5's
// empty fallback also accepts unknown selectors, so lack of an answer alone
// must never be treated as proof that a new method is unavailable.
pub(super) const LEGACY_CODE_HASH: &str =
    "18d700b97b9d01105a67889c63e2dfa6ba0a87b7093f3e731f9869d999d3bf75";
pub(super) const BATCH_UNSUPPORTED: &str = "PM5_PERSONAL_HISTORY_METHOD_UNAVAILABLE";

fn position(
    bet_id: u64,
    fields: &[Token],
    wallet: &str,
) -> Result<(String, PersonalPosition), String> {
    let event_id = tok_u64(fields, "eventId")?;
    let outcome_index = tok_u8(fields, "outcome")?;
    let amount = tok_u128(fields, "amount")?;
    if bet_id == 0
        || bet_id > 9_007_199_254_740_991
        || event_id == 0
        || event_id > 9_007_199_254_740_991
        || !(1..=2).contains(&outcome_index)
        || amount == 0
    {
        return Err("Invalid historical position".into());
    }
    let owner = catalog::canonical_wallet(&tok_address(fields, "owner")?)?;
    let owned = creation_receipt::same_address(&owner, wallet);
    Ok((
        owner,
        PersonalPosition {
            bet_id,
            event_id,
            outcome_index,
            amount_nano: amount.to_string(),
            owned,
        },
    ))
}

fn page_input(user: &Token, offset: u64, limit: u64) -> [Token; 3] {
    [
        user.clone(),
        Token::new("offset", TokenValue::Uint(AbiUint::new(offset as u128, 64))),
        Token::new("limit", TokenValue::Uint(AbiUint::new(limit as u128, 8))),
    ]
}

fn collect_page(
    tokens: &[Token],
    expected: u64,
    wallet: &str,
    positions: &mut HashMap<u64, (String, PersonalPosition)>,
) -> Result<(), String> {
    let value = tokens
        .iter()
        .find(|token| token.name == "value0")
        .ok_or("Missing personal history page")?;
    let TokenValue::Array(_, rows) = &value.value else {
        return Err("Invalid personal history page".into());
    };
    if rows.len() as u64 != expected {
        return Err("Incomplete personal history page".into());
    }
    for row in rows {
        let TokenValue::Tuple(fields) = row else {
            return Err("Invalid personal history row".into());
        };
        let bet_id = tok_u64(fields, "betId")?;
        let row = position(bet_id, fields, wallet)?;
        // Repurchase repeats an ID in the historical index. Its current fields
        // must agree everywhere in this same account, even across page boundaries.
        if positions
            .get(&bet_id)
            .is_some_and(|previous| previous != &row)
        {
            return Err("Conflicting personal history rows".into());
        }
        positions.insert(bet_id, row);
    }
    Ok(())
}

fn legacy(
    wallet: &str,
    count: u64,
    user: Token,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<PersonalPosition>, String> {
    if count > MAX_LEGACY_POSITIONS {
        return Err(
            "Personal history requires the batched PM5 read update (legacy limit 10000 records)"
                .into(),
        );
    }
    let mut ids = HashSet::new();
    for index in 0..count {
        let id = tok_u64(
            &get(
                "getUserBetIdAt",
                &[
                    user.clone(),
                    Token::new("index", TokenValue::Uint(AbiUint::new(index as u128, 32))),
                ],
            )?,
            "value0",
        )?;
        if id == 0 || id > 9_007_199_254_740_991 {
            return Err("Invalid personal index entry".into());
        }
        ids.insert(id);
    }
    let mut result = Vec::new();
    for bet_id in ids {
        let fields = get(
            "getPosition",
            &[Token::new(
                "betId",
                TokenValue::Uint(AbiUint::new(bet_id as u128, 64)),
            )],
        )?;
        result.push(position(bet_id, &fields, wallet)?.1);
    }
    Ok(result)
}

pub(super) fn read(
    wallet: &str,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<PersonalPosition>, String> {
    let user = make_addr_token("user", wallet)?;
    let count = tok_u64(&get("getUserBetCount", &[user.clone()])?, "value0")?;
    if count > MAX_INDEX {
        return Err("Personal index exceeds the current view limit (100000 records)".into());
    }
    if count == 0 {
        return Ok(Vec::new());
    }
    let limit = count.min(100);
    let first = match get("getUserPositionsPage", &page_input(&user, 0, limit)) {
        Ok(page) => page,
        Err(error) if error == BATCH_UNSUPPORTED => return legacy(wallet, count, user, get),
        Err(error) => return Err(error),
    };
    let mut positions = HashMap::new();
    collect_page(&first, limit, wallet, &mut positions)?;
    let mut offset = limit;
    while offset < count {
        let limit = (count - offset).min(100);
        let page = get("getUserPositionsPage", &page_input(&user, offset, limit))?;
        collect_page(&page, limit, wallet, &mut positions)?;
        offset += limit;
    }
    Ok(positions
        .into_values()
        .map(|(_, position)| position)
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tvm_abi::ParamType;
    const A: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const B: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name: &str, value: u128, bits: usize) -> Token {
        Token::new(name, TokenValue::Uint(AbiUint::new(value, bits)))
    }
    fn row(id: u64) -> Vec<Token> {
        vec![
            uint("betId", id as u128, 64),
            uint("eventId", (id % 45 + 1) as u128, 64),
            make_addr_token("owner", if id % 2 == 0 { A } else { B }).unwrap(),
            uint("outcome", (id % 2 + 1) as u128, 8),
            uint(
                "amount",
                if id % 2 == 0 {
                    u128::MAX
                } else {
                    9_007_199_254_740_993
                },
                128,
            ),
        ]
    }
    fn page(rows: Vec<Vec<Token>>) -> Vec<Token> {
        vec![Token::new(
            "value0",
            TokenValue::Array(
                ParamType::Tuple(Vec::new()),
                rows.into_iter().map(TokenValue::Tuple).collect(),
            ),
        )]
    }
    fn fixture(count: u64, name: &str, input: &[Token]) -> Result<Vec<Token>, String> {
        if name == "getUserBetCount" {
            return Ok(vec![uint("value0", count as u128, 64)]);
        }
        assert_eq!(
            name, "getUserPositionsPage",
            "Batch path must never read single IDs/positions"
        );
        assert!(creation_receipt::same_address(
            &tok_address(input, "user")?,
            A
        ));
        let offset = tok_u64(input, "offset")?;
        let limit = u64::from(tok_u8(input, "limit")?);
        Ok(page((offset + 1..=offset + limit).map(row).collect()))
    }
    #[test]
    fn ten_thousand_positions_need_one_hundred_batches_and_preserve_exact_owner_and_amount() {
        let mut calls = 0;
        let positions = read(A, &mut |name, input| {
            if name == "getUserPositionsPage" {
                calls += 1;
            }
            fixture(10_000, name, input)
        })
        .unwrap();
        assert_eq!(calls, 100);
        assert_eq!(positions.len(), 10_000);
        assert_eq!(positions.iter().filter(|p| p.owned).count(), 5_000);
        assert!(positions.iter().all(|p| p.amount_nano
            == if p.owned {
                u128::MAX.to_string()
            } else {
                "9007199254740993".into()
            }));
    }
    #[test]
    fn hundred_thousand_records_and_partial_final_page_are_complete() {
        for (count, expected_calls, last) in [(100_000, 1_000, 100), (205, 3, 5)] {
            let mut calls = 0;
            let mut limits = Vec::new();
            let positions = read(A, &mut |name, input| {
                if name == "getUserPositionsPage" {
                    calls += 1;
                    limits.push(tok_u8(input, "limit")?);
                }
                fixture(count, name, input)
            })
            .unwrap();
            assert_eq!(positions.len() as u64, count);
            assert_eq!(calls, expected_calls);
            assert_eq!(*limits.last().unwrap(), last);
            assert!(positions.iter().any(|p| p.bet_id == count));
        }
    }
    #[test]
    fn empty_or_excessive_count_is_decided_without_reading_positions() {
        for count in [0, MAX_INDEX + 1] {
            let result = read(A, &mut |name, _| {
                assert_eq!(name, "getUserBetCount");
                Ok(vec![uint("value0", count as u128, 64)])
            });
            if count == 0 {
                assert!(result.unwrap().is_empty());
            } else {
                assert!(result.is_err());
            }
        }
    }
    #[test]
    fn legacy_fallback_is_only_for_exact_unsupported_method_and_has_its_own_work_bound() {
        let mut id_reads = 0;
        let mut position_reads = 0;
        let positions = read(A, &mut |name, input| match name {
            "getUserBetCount" => Ok(vec![uint("value0", 3, 64)]),
            "getUserPositionsPage" => Err(BATCH_UNSUPPORTED.into()),
            "getUserBetIdAt" => {
                id_reads += 1;
                Ok(vec![uint(
                    "value0",
                    if tok_u64(input, "index")? == 1 { 2 } else { 1 },
                    64,
                )])
            }
            "getPosition" => {
                position_reads += 1;
                Ok(row(tok_u64(input, "betId")?))
            }
            _ => panic!("Unexpected getter {name}"),
        })
        .unwrap();
        assert_eq!(positions.len(), 2);
        assert_eq!(id_reads, 3);
        assert_eq!(position_reads, 2);
        for error in [
            "unavailable",
            "TVM failed 60",
            "decode_output: wrong layout",
        ] {
            assert_eq!(
                read(A, &mut |name, _| match name {
                    "getUserBetCount" => Ok(vec![uint("value0", 1, 64)]),
                    "getUserPositionsPage" => Err(error.into()),
                    _ => panic!("Unexpected legacy fallback"),
                })
                .unwrap_err(),
                error
            );
        }
        assert!(read(A, &mut |name, _| match name {
            "getUserBetCount" => Ok(vec![uint("value0", 10001, 64)]),
            "getUserPositionsPage" => Err(BATCH_UNSUPPORTED.into()),
            _ => panic!("Legacy work limit must precede index reads"),
        })
        .unwrap_err()
        .contains("batched PM5 read update"));
    }
    #[test]
    fn malformed_first_page_never_becomes_legacy_or_partial_success() {
        let mut variants = vec![
            vec![],
            page(vec![]),
            page(vec![row(1), row(2)]),
            vec![Token::new("value0", TokenValue::Bool(false))],
            vec![Token::new(
                "value0",
                TokenValue::Array(
                    ParamType::Uint(64),
                    vec![TokenValue::Uint(AbiUint::new(1, 64))],
                ),
            )],
        ];
        for (field, value) in [
            ("betId", 0),
            ("betId", 9_007_199_254_740_992),
            ("eventId", 0),
            ("eventId", 9_007_199_254_740_992),
            ("outcome", 0),
            ("outcome", 3),
            ("amount", 0),
        ] {
            let mut data = row(1);
            let token = data.iter_mut().find(|token| token.name == field).unwrap();
            let TokenValue::Uint(previous) = &token.value else {
                panic!()
            };
            token.value = TokenValue::Uint(AbiUint::new(value, previous.size));
            variants.push(page(vec![data]));
        }
        for field in ["betId", "eventId", "owner", "outcome", "amount"] {
            let mut data = row(1);
            data.retain(|token| token.name != field);
            variants.push(page(vec![data]));
        }
        for data in variants {
            assert!(read(A, &mut |name, _| match name {
                "getUserBetCount" => Ok(vec![uint("value0", 1, 64)]),
                "getUserPositionsPage" => Ok(data.clone()),
                _ => panic!("Broken batch must not fall back"),
            })
            .is_err());
        }
    }
    #[test]
    fn repurchased_ids_deduplicate_across_batches_but_conflicting_current_fields_fail() {
        for conflict in [false, true] {
            let result = read(A, &mut |name, input| {
                if name == "getUserBetCount" {
                    return Ok(vec![uint("value0", 101, 64)]);
                }
                if tok_u64(input, "offset")? == 0 {
                    return fixture(101, name, input);
                }
                let mut data = row(1);
                if conflict {
                    data.iter_mut()
                        .find(|token| token.name == "owner")
                        .unwrap()
                        .value = make_addr_token("owner", A)?.value;
                }
                Ok(page(vec![data]))
            });
            if conflict {
                assert!(result.is_err());
            } else {
                assert_eq!(result.unwrap().len(), 100);
            }
        }
    }
    #[test]
    fn failed_later_batch_does_not_fall_back_or_return_a_partial_history() {
        for error in [BATCH_UNSUPPORTED, "snapshot read failed"] {
            assert_eq!(
                read(A, &mut |name, input| {
                    if name == "getUserBetCount" || tok_u64(input, "offset")? == 0 {
                        fixture(101, name, input)
                    } else {
                        Err(error.into())
                    }
                })
                .unwrap_err(),
                error
            );
        }
    }
}
