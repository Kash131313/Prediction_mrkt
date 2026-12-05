//! Read-only pages from one immutable PM5 account; no skipped records or guessed zeroes.
use super::*;

pub(super) fn read_event(event_id: u64, get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<EventData, String> {
    if event_id == 0 || event_id > 9_007_199_254_740_991 { return Err("Invalid event ID".into()); }
    let input = [event_id_token(event_id)];
    let meta = get("getEventMeta", &input)?;
    let config = claims::map_fields(&get("eventConfigs", &[])?, "eventConfigs", event_id)?;
    read_event_details(event_id, meta, config, get)
}

// Only the requested config tuple is copied; the full map stays owned by the page.
pub(super) fn read_event_details(event_id: u64, meta: Vec<Token>, event_config: Vec<Token>,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<EventData, String> {
    let input = [event_id_token(event_id)];
    let text = get("getEventText", &input)?;
    let timing = get("getEventTimingV2", &input)?;
    let private_meta = get("getPrivateBetMeta", &input)?;
    let participant_count = u32::try_from(tok_u64(&get("getEventBetCount", &input)?, "value0")?)
        .map_err(|_| "Event position count exceeds display range")?;
    let bet_token = event_token_from_getter(&get("getEventToken", &input)?)?;
    let total_pool_nano = tok_u128(&meta, "totalPool")?;
    let private_pool_nano = tok_u128(&meta, "privatePool")?;
    let public_pool_nano = tok_u128(&meta, "publicPool")?;
    let status = tok_u8(&meta, "status")?;
    let outcome_count = tok_u8(&meta, "outcomeCount")?;
    if !(1..=7).contains(&status) || outcome_count != 2 { return Err("Invalid event metadata".into()); }
    let min_bet_nano = tok_u128(&event_config, "minBet")?;
    let max_bet_nano = tok_u128(&event_config, "maxBet")?;
    let platform_percent = tok_u8(&event_config, "platformPercent")?;
    let creator_percent = tok_u8(&meta, "creatorFeePercent")?;
    let is_private = tok_bool(&meta, "isPrivate")?;
    let is_published = tok_bool(&meta, "isPublished")?;
    if min_bet_nano == 0 || (max_bet_nano != 0 && max_bet_nano < min_bet_nano)
        || platform_percent > 100 || creator_percent > 100
        || ((!is_private || is_published) && u16::from(platform_percent) + u16::from(creator_percent) > 100) {
        return Err("Не удалось проверить лимиты или комиссии события.".into());
    }
    let mut outcomes = Vec::new();
    let mut pools = Vec::new();
    for index in 1..=outcome_count {
        let input = [event_id_token(event_id), Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(index as u128, 8)))];
        outcomes.push(tok_string(&get("getOutcomeName", &input)?, "value0")?);
        let pool = get("getOutcomePools", &input)?;
        let sum = tok_u128(&pool, "privatePool")?.checked_add(tok_u128(&pool, "publicPool")?).ok_or("Outcome pool overflow")?;
        pools.push(fmt_nano_token(sum, bet_token));
    }
    Ok(EventData {
        id: event_id,
        creator: tok_address(&meta, "creator")?,
        opponent: tok_address(&meta, "opponent")?,
        title: tok_string(&text, "title")?,
        category: tok_string(&text, "category")?,
        sources: tok_string(&text, "sources")?,
        conditions: tok_string(&text, "conditions")?,
        created_at: tok_u32(&meta, "createdAt")?,
        outcome_count: tok_u8(&meta, "outcomeCount")?,
        betting_deadline: tok_u32(&timing, "bettingDeadline")?,
        deadline: tok_u32(&meta, "deadline")?,
        status_code: status,
        // 16.07.2026: раньше здесь всегда стоял 0 — getEventMeta не отдавала
        // creatorFeePercent вообще, поэтому страница события всегда показывала
        // комиссию создателя как "0%" независимо от того, что реально хранится
        // в контракте. Добавили поле в getEventMeta (только геттер, storage не
        // трогали) — читаем реальное значение.
        fee_percent: creator_percent,
        platform_percent,
        total_pool: fmt_nano_token(total_pool_nano, bet_token),
        private_pool: fmt_nano_token(private_pool_nano, bet_token),
        public_pool: fmt_nano_token(public_pool_nano, bet_token),
        creator_deposit: fmt_nano_token(tok_u128(&meta, "creatorDeposit")?, bet_token),
        required_public_deposit: fmt_nano_token(
            tok_u128(&private_meta, "requiredPublicDeposit")?,
            bet_token,
        ),
        participant_count,
        winner: tok_u8(&meta, "winner")?,
        resolved: status == 5,
        cancelled: status == 6,
        disputed: status == 4,
        is_private,
        invite_accepted: tok_bool(&meta, "inviteAccepted")?,
        is_published,
        creator_outcome: tok_u8(&private_meta, "creatorOutcome")?,
        opponent_outcome: tok_u8(&private_meta, "opponentOutcome")?,
        pending_winner: tok_u8(&private_meta, "pendingWinner")?,
        result_proposer: tok_address(&private_meta, "resultProposer")?,
        creator_publication_approved: tok_bool(&private_meta, "creatorPublicationApproved")?,
        opponent_publication_approved: tok_bool(&private_meta, "opponentPublicationApproved")?,
        cooling_end: tok_u32(&timing, "coolingEnd")?,
        resolve_by: tok_u32(&timing, "resolveBy")?,
        dispute_expires_at: tok_u32(&timing, "disputeExpiresAt")?,
        outcomes,
        pools,
        min_bet: min_bet_nano.to_string(),
        max_bet: max_bet_nano.to_string(),
        bet_token,
    })
}

#[derive(Debug, Serialize)]
pub struct EventPage {
    pub events: Vec<EventData>,
    pub next_before: Option<u64>,
    pub has_more: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct PersonalPosition {
    pub bet_id: u64,
    pub event_id: u64,
    pub outcome_index: u8,
    pub amount_nano: String,
    pub owned: bool,
}
#[derive(Debug, Serialize)]
pub struct PersonalPage {
    pub wallet: String,
    pub events: Vec<EventData>,
    pub positions: Vec<PersonalPosition>,
    pub next_before: Option<u64>,
    pub has_more: bool,
}

fn validate_page(before: Option<u64>, limit: u8) -> Result<(), String> {
    if limit == 0 || limit > 50 || matches!(before, Some(0))
        || before.is_some_and(|id| id > 9_007_199_254_740_991) {
        return Err("Invalid event page".into());
    }
    Ok(())
}

pub(super) fn public_page(before: Option<u64>, limit: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<EventPage, String> {
    snapshot_page(before, limit, PageScope::Public, &mut get)
}

#[derive(Clone,Copy,PartialEq,Eq)]
pub(super) enum PageScope { Public, Admin, Disputed }
// All getters run against the caller's one immutable account.
pub(super) fn snapshot_page(before: Option<u64>, limit: u8, scope: PageScope,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<EventPage, String> {
    validate_page(before, limit)?;
    let mut configs = None;
    let total = tok_u64(&get("getTotalEvents", &[])?, "value0")?;
    if total > 9_007_199_254_740_991 { return Err("Event IDs exceed display range".into()); }
    let last = before.map_or(total, |id| total.min(id - 1));
    let first = last.saturating_sub(u64::from(limit)).saturating_add(1);
    let mut events = Vec::new();
    for id in (first..=last).rev() {
        let meta = get("getEventMeta", &[event_id_token(id)])?;
        if scope == PageScope::Public && tok_bool(&meta, "isPrivate")? && !tok_bool(&meta, "isPublished")? { continue; }
        if scope == PageScope::Disputed {
            let status=tok_u8(&meta,"status")?;
            if !(1..=7).contains(&status) { return Err("Invalid event status".into()); }
            if status != 4 { continue; }
        }
        if configs.is_none() { configs = Some(get("eventConfigs", &[])?); }
        let config = claims::map_fields(configs.as_ref().unwrap(), "eventConfigs", id)?;
        events.push(read_event_details(id, meta, config, get)?);
    }
    let has_more = first > 1;
    Ok(EventPage { events, has_more, next_before: has_more.then_some(first) })
}

// The creator index is append-only in PM5. Read the requested slice backwards;
// new entries do not shift older offsets. No full-history scan or skipped failures.
pub(super) fn creator_page(wallet: &str, before: Option<u64>, limit: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<EventPage, String> {
    validate_page(before, limit)?;
    let wallet = canonical_wallet(wallet)?;
    let user = make_addr_token("user", &wallet)?;
    let total = tok_u64(&get("getCreatedEventCount", &[user.clone()])?, "value0")?;
    if total > u64::from(u32::MAX) { return Err("Creator index exceeds the PM5 uint32 read range".into()); }
    let end = before.unwrap_or(total);
    if end > total { return Err("Creator index changed; refresh the search".into()); }
    let start = end.saturating_sub(u64::from(limit));
    let input = [user, Token::new("offset", TokenValue::Uint(AbiUint::new(start as u128, 64))),
        Token::new("limit", TokenValue::Uint(AbiUint::new((end-start) as u128, 8)))];
    let ids = if end == 0 { vec![] } else { tok_array_u64(&get("getCreatedEventIdsPage", &input)?, "value0")? };
    if ids.len() as u64 != end-start || ids.iter().any(|id| *id == 0 || *id > 9_007_199_254_740_991)
        || ids.windows(2).any(|pair| pair[0] >= pair[1]) { return Err("Incomplete or invalid creator index".into()); }
    let configs = if ids.is_empty() {vec![]} else {get("eventConfigs", &[])?};
    let mut events = Vec::new();
    for id in ids.into_iter().rev() {
        let meta = get("getEventMeta", &[event_id_token(id)])?;
        if !creation_receipt::same_address(&tok_address(&meta,"creator")?, &wallet) { return Err("Creator index belongs to another wallet".into()); }
        let config = claims::map_fields(&configs,"eventConfigs",id)?;
        events.push(read_event_details(id,meta,config,&mut get)?);
    }
    Ok(EventPage {events,has_more:start > 0,next_before:(start > 0).then_some(start)})
}

// Existing PM5 page getters preserve index order and return at most 100 IDs.
// Keep the explicit bound and exact lengths: a broken page must fail the whole read.
fn indexed_event_ids(wallet: &str, count_name: &str, page_name: &str,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<HashSet<u64>, String> {
    let user = make_addr_token("user", wallet)?;
    let count = tok_u64(&get(count_name, &[user.clone()])?, "value0")?;
    if count > personal_history::MAX_INDEX { return Err("Personal index exceeds the current view limit (100000 records)".into()); }
    let mut ids = HashSet::new();
    let mut offset = 0;
    while offset < count {
        let limit = (count - offset).min(100);
        let input = [user.clone(), Token::new("offset", TokenValue::Uint(AbiUint::new(offset as u128, 64))),
            Token::new("limit", TokenValue::Uint(AbiUint::new(limit as u128, 8)))];
        let page = tok_array_u64(&get(page_name, &input)?, "value0")?;
        if page.len() as u64 != limit { return Err("Incomplete personal index".into()); }
        for id in page {
            if id == 0 || id > 9_007_199_254_740_991 { return Err("Invalid personal index entry".into()); }
            ids.insert(id);
        }
        offset += limit;
    }
    Ok(ids)
}

pub(super) struct PersonalIndex {
    wallet: String,
    created: HashSet<u64>,
    invited: HashSet<u64>,
    ids: Vec<u64>,
    positions: HashMap<u64,Vec<PersonalPosition>>,
}

pub(super) fn canonical_wallet(wallet: &str) -> Result<String,String> {
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet,&canonical) { return Err("Invalid market wallet".into()); }
    Ok(canonical)
}

// These PM5 index/position getters read stored fields only, not the local clock.
fn prepare_personal_index(wallet: &str,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PersonalIndex, String> {
    let created = indexed_event_ids(wallet, "getCreatedEventCount", "getCreatedEventIdsPage", &mut get)?;
    let invited = indexed_event_ids(wallet, "getInvitationCount", "getInvitationIdsPage", &mut get)?;
    let history = personal_history::read(wallet, &mut get)?;
    let mut ids = created.iter().chain(&invited).copied().collect::<HashSet<_>>();
    let mut positions: HashMap<u64,Vec<PersonalPosition>> = HashMap::new();
    for position in history {
        ids.insert(position.event_id);
        positions.entry(position.event_id).or_default().push(position);
    }
    let mut ids = ids.into_iter().collect::<Vec<_>>();
    ids.sort_unstable_by(|a,b| b.cmp(a));
    Ok(PersonalIndex { wallet:wallet.into(), created, invited, ids, positions })
}

fn personal_page_from_index(index: &PersonalIndex, before: Option<u64>, limit: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PersonalPage,String> {
    // Descending IDs: binary search avoids scanning the full union on every page.
    let start = before.map_or(0,|cursor|index.ids.partition_point(|id|*id>=cursor));
    let end = (start+usize::from(limit)).min(index.ids.len());
    let ids = &index.ids[start..end];
    let has_more = end<index.ids.len();
    let next_before = if has_more { ids.last().copied() } else { None };
    let mut events = Vec::new();
    let configs = if ids.is_empty() { Vec::new() } else { get("eventConfigs", &[])? };
    for id in ids {
        let meta = get("getEventMeta", &[event_id_token(*id)])?;
        let config = claims::map_fields(&configs, "eventConfigs", *id)?;
        let event = read_event_details(*id, meta, config, &mut get)?;
        if index.created.contains(id) && !creation_receipt::same_address(&event.creator, &index.wallet) {
            return Err("Created-event index belongs to another wallet".into());
        }
        if index.invited.contains(id) && (!event.is_private || !creation_receipt::same_address(&event.opponent, &index.wallet)) {
            return Err("Invitation index belongs to another wallet".into());
        }
        events.push(event);
    }
    let mut positions = ids.iter().filter_map(|id|index.positions.get(id)).flatten().cloned().collect::<Vec<_>>();
    positions.sort_unstable_by_key(|position| position.bet_id);
    Ok(PersonalPage { wallet:index.wallet.clone(), events, positions, has_more, next_before })
}

#[cfg(test)]
pub(super) fn personal_page(wallet: &str, before: Option<u64>, limit: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PersonalPage,String> {
    validate_page(before,limit)?;
    let wallet = canonical_wallet(wallet)?;
    let index = prepare_personal_index(&wallet,&mut get)?;
    personal_page_from_index(&index,before,limit,get)
}

pub(super) fn cached_personal_page(wallet: &str, before: Option<u64>, limit: u8,
    key: index_cache::SnapshotKey, cache: &index_cache::SnapshotCache<PersonalIndex>,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PersonalPage,String> {
    validate_page(before,limit)?;
    let wallet = canonical_wallet(wallet)?;
    if !key.matches_wallet(&wallet) { return Err("Personal index belongs to another wallet".into()); }
    let index = cache.read(key,||prepare_personal_index(&wallet,&mut get))?;
    // Event metadata/configs remain freshly read from the same current account.
    personal_page_from_index(&index,before,limit,get)
}

pub(super) fn invitation_page(wallet: &str, offset: u64, limit: u8,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<InvitationPage,String> {
    if limit == 0 || limit > 100 { return Err("Invalid invitation page size".into()); }
    let user = make_addr_token("user",wallet)?;
    let total = tok_u64(&get("getInvitationCount", &[user.clone()])?, "value0")?;
    if total > 10000 { return Err("Invitation history exceeds the current view limit".into()); }
    let input = [user, Token::new("offset",TokenValue::Uint(AbiUint::new(offset as u128,64))),
        Token::new("limit",TokenValue::Uint(AbiUint::new(limit as u128,8)))];
    let ids = tok_array_u64(&get("getInvitationIdsPage", &input)?, "value0")?;
    let expected = total.saturating_sub(offset).min(u64::from(limit));
    if ids.len() as u64 != expected || ids.iter().any(|id| *id == 0 || *id > 9_007_199_254_740_991)
        || ids.iter().collect::<HashSet<_>>().len() != ids.len() { return Err("Incomplete invitation page".into()); }
    Ok(InvitationPage { ids,total })
}

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const B: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name:&str,n:u128,bits:usize)->Token { Token::new(name,TokenValue::Uint(AbiUint::new(n,bits))) }
    fn boolean(name:&str,value:bool)->Token {Token::new(name,TokenValue::Bool(value))}
    fn string(name:&str,value:&str)->Token {Token::new(name,TokenValue::String(value.into()))}
    fn fixture(name:&str,input:&[Token])->Result<Vec<Token>,String> {
        let id = input.iter().find(|t|t.name=="eventId").map(|_|tok_u64(input,"eventId")).transpose()?.unwrap_or(1);
        Ok(match name {
            "getTotalEvents"=>vec![uint("value0",45,64)],
            "getEventMeta"=>vec![make_addr_token("creator",A)?,make_addr_token("opponent",B)?,uint("createdAt",100,32),uint("deadline",300,32),uint("status",1,8),uint("outcomeCount",2,8),uint("winner",255,8),boolean("isPrivate",false),boolean("inviteAccepted",false),boolean("isPublished",false),uint("totalPool",10,128),uint("privatePool",0,128),uint("publicPool",10,128),uint("creatorDeposit",1,128),uint("creatorFeePercent",1,8)],
            "getEventText"=>vec![string("title",&format!("Event {id}")),string("category","sports"),string("sources",""),string("conditions","")],
            "getEventTimingV2"=>vec![uint("bettingDeadline",200,32),uint("coolingEnd",0,32),uint("resolveBy",400,32),uint("disputeExpiresAt",0,32)],
            "getPrivateBetMeta"=>vec![uint("requiredPublicDeposit",0,128),uint("creatorOutcome",1,8),uint("opponentOutcome",2,8),uint("pendingWinner",0,8),make_addr_token("resultProposer",B)?,boolean("creatorPublicationApproved",false),boolean("opponentPublicationApproved",false)],
            "getEventBetCount"=>vec![uint("value0",2,64)],
            "getEventToken"=>vec![uint("value0",3,32)],
            "getOutcomeName"=>vec![string("value0",if tok_u8(input,"outcomeIndex")?==1 {"Yes"}else{"No"})],
            "getOutcomePools"=>vec![uint("privatePool",0,128),uint("publicPool",5,128)],
            "eventConfigs"=>vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                (1..=100).map(|id|(id.to_string(),TokenValue::Tuple(vec![uint("minBet",1,128),uint("maxBet",0,128),uint("platformPercent",3,8)]))).collect()))],
            _=>return Err(format!("Unexpected getter {name}")),
        })
    }
    #[test]
    fn admin_catalog_reaches_all_private_events_without_the_120_record_cap() {
        let mut before=None;let mut ids=vec![];
        loop {
            let page=snapshot_page(before,20,PageScope::Admin,&mut |name,input| {
                if name=="getTotalEvents" {return Ok(vec![uint("value0",145,64)]);}
                if name=="eventConfigs" {
                    let mut data=fixture(name,input)?;
                    if let TokenValue::Map(_,_,map)=&mut data[0].value {
                        let v=map.get("1").unwrap().clone();for id in 101..=145 {map.insert(id.to_string(),v.clone());}
                    }
                    return Ok(data);
                }
                let mut data=fixture(name,input)?;
                if name=="getEventMeta" {data.iter_mut().find(|t|t.name=="isPrivate").unwrap().value=TokenValue::Bool(true);}
                Ok(data)
            }).unwrap();
            assert!(page.events.len()<=20);ids.extend(page.events.iter().map(|e|e.id));before=page.next_before;
            if !page.has_more {break;}
        }
        assert_eq!(ids,(1..=145).rev().collect::<Vec<_>>());
    }
    #[test]
    fn a_creator_with_10000_events_reads_only_twenty_index_entries() {
        let mut calls=HashMap::<String,usize>::new();
        let page=creator_page(A,None,20,|name,input| {
            *calls.entry(name.into()).or_default()+=1;
            match name {
                "getCreatedEventCount"=>Ok(vec![uint("value0",10000,64)]),
                "getCreatedEventIdsPage"=>{
                    assert_eq!(tok_u64(input,"offset")?,9980);assert_eq!(tok_u8(input,"limit")?,20);
                    Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),(9981..=10000).map(|id|TokenValue::Uint(AbiUint::new(id,64))).collect()))])
                },
                "eventConfigs"=>{
                    let mut data=fixture(name,input)?;
                    if let TokenValue::Map(_,_,map)=&mut data[0].value {let v=map.get("1").unwrap().clone();map.clear();for id in 9981..=10000 {map.insert(id.to_string(),v.clone());}}
                    Ok(data)
                },
                _=>fixture(name,input),
            }
        }).unwrap();
        assert_eq!(page.events.iter().map(|e|e.id).collect::<Vec<_>>(),(9981..=10000).rev().collect::<Vec<_>>());
        assert_eq!(page.next_before,Some(9980));assert_eq!(calls["getCreatedEventIdsPage"],1);
        assert_eq!(calls["getEventMeta"],20);assert_eq!(calls["eventConfigs"],1);
    }
    fn creator_fixture(name:&str,input:&[Token])->Result<Vec<Token>,String> {
        match name {
            "getCreatedEventCount"=>Ok(vec![uint("value0",45,64)]),
            "getCreatedEventIdsPage"=>{
                let start=tok_u64(input,"offset")?;let size=tok_u8(input,"limit")?;
                Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                    (start+1..=start+u64::from(size)).map(|id|TokenValue::Uint(AbiUint::new(id as u128,64))).collect()))])
            },_=>fixture(name,input),
        }
    }
    #[test]
    fn creator_offsets_reach_older_events_when_new_entries_are_appended() {
        let mut before=None;let mut ids=vec![];
        loop {
            let page=creator_page(A,before,20,|name,input|if name=="getCreatedEventCount" && before.is_some() {
                Ok(vec![uint("value0",50,64)])
            }else{creator_fixture(name,input)}).unwrap();
            ids.extend(page.events.iter().map(|e|e.id));before=page.next_before;
            if !page.has_more {break;}
        }
        assert_eq!(ids,(1..=45).rev().collect::<Vec<_>>());
    }
    #[test]
    fn creator_pages_reject_incomplete_duplicate_reversed_wrong_owner_and_failed_records() {
        for broken in 0..6 {
            assert!(creator_page(A,None,20,|name,input| {
                if broken==5 && name=="getEventText" {return Err("unavailable".into());}
                let mut data=creator_fixture(name,input)?;
                if name=="getCreatedEventIdsPage" {if let TokenValue::Array(_,ids)=&mut data[0].value {
                    match broken {0=>{ids.pop();},1=>{ids[1]=ids[0].clone();},2=>{ids.reverse();},3=>{ids[0]=TokenValue::Uint(AbiUint::new(0,64));},_=>{}}
                }}
                if broken==4 && name=="getEventMeta" {data.iter_mut().find(|t|t.name=="creator").unwrap().value=make_addr_token("creator",B)?.value;}
                Ok(data)
            }).is_err());
        }
        for (before,limit) in [(Some(46),20),(Some(0),20),(None,0),(None,51)] {assert!(creator_page(A,before,limit,creator_fixture).is_err());}
        assert!(creator_page("invalid",None,20,creator_fixture).is_err());
        assert!(creator_page(A,None,20,|_,_|Ok(vec![uint("value0",u128::from(u32::MAX)+1,64)])).is_err());
    }
    #[test]
    fn dispute_pages_keep_empty_intermediate_pages_and_read_only_disputed_details() {
        let empty=snapshot_page(None,20,PageScope::Disputed,&mut fixture).unwrap();assert!(empty.events.is_empty());assert!(empty.has_more);
        let mut text_reads=0;
        let old=snapshot_page(Some(26),20,PageScope::Disputed,&mut |name,input| {
            let mut data=fixture(name,input)?;
            if name=="getEventMeta" && tok_u64(input,"eventId")?==7 {data.iter_mut().find(|t|t.name=="status").unwrap().value=uint("status",4,8).value;}
            if name=="getEventText" {text_reads+=1;}
            Ok(data)
        }).unwrap();
        assert_eq!(old.events.iter().map(|e|e.id).collect::<Vec<_>>(),vec![7]);assert_eq!(text_reads,1);assert!(old.has_more);
        assert!(snapshot_page(None,20,PageScope::Disputed,&mut |name,input| {
            let mut data=fixture(name,input)?;
            if name=="getEventMeta" {data.iter_mut().find(|t|t.name=="status").unwrap().value=uint("status",0,8).value;}
            Ok(data)
        }).is_err());
    }
    #[test]
    fn creator_empty_last_and_equivalent_address_pages_are_exact() {
        let empty=creator_page(A,None,20,|name,_|if name=="getCreatedEventCount" {Ok(vec![uint("value0",0,64)])}else{panic!()}).unwrap();
        assert!(empty.events.is_empty());assert!(!empty.has_more);
        let last=creator_page(&format!("{}::{}",DAPP_ID,&A[2..]),Some(1),20,creator_fixture).unwrap();
        assert_eq!(last.events[0].id,1);assert!(last.next_before.is_none());assert!(!last.has_more);
    }
    #[test]
    fn exclusive_cursor_reaches_all_45_ids_without_duplicates_when_new_events_arrive() {
        let mut before=None;let mut ids=Vec::new();let mut page=0;
        loop {
            let result=public_page(before,20,|name,input|{
                if name=="getTotalEvents" && page>0 {Ok(vec![uint("value0",50,64)])} else {fixture(name,input)}
            }).unwrap();
            ids.extend(result.events.iter().map(|e|e.id));before=result.next_before;page+=1;
            if !result.has_more {break;}
        }
        assert_eq!(ids,(1..=45).rev().collect::<Vec<_>>());assert_eq!(page,3);
    }
    #[test]
    fn hidden_private_records_advance_cursor_without_exposing_their_text() {
        let result=public_page(None,20,|name,input| {
            if name=="getEventText" {panic!("Private title must not be read");}
            let mut data=fixture(name,input)?;
            if name=="getEventMeta" {data.iter_mut().find(|t|t.name=="isPrivate").unwrap().value=TokenValue::Bool(true);}
            Ok(data)
        }).unwrap();
        assert!(result.events.is_empty());assert_eq!(result.next_before,Some(26));assert!(result.has_more);
    }
    #[test]
    fn a_missing_event_field_count_name_or_pool_fails_the_whole_page() {
        for missing in ["getEventMeta","getEventText","getEventTimingV2","getPrivateBetMeta","getEventBetCount","getEventToken","getOutcomeName","getOutcomePools","eventConfigs"] {
            assert!(public_page(None,20,|name,input|if name==missing {Err("unavailable".into())} else {fixture(name,input)}).is_err(),"{missing}");
        }
        for field in ["bettingDeadline","value0"] {
            assert!(read_event(1,&mut |name,input|{
                let mut data=fixture(name,input)?;
                if (name=="getEventTimingV2" && field=="bettingDeadline") || (name=="getEventBetCount" && field=="value0") {data.retain(|t|t.name!=field);}
                Ok(data)
            }).is_err());
        }
    }
    #[test]
    fn empty_and_invalid_pages_are_distinct_and_config_is_read_once() {
        for (before,limit) in [(Some(0),20),(None,0),(None,51)] {assert!(public_page(before,limit,fixture).is_err());}
        let empty=public_page(None,20,|name,_|if name=="getTotalEvents" {Ok(vec![uint("value0",0,64)])}else{panic!()}).unwrap();
        assert!(empty.events.is_empty());assert!(!empty.has_more);
        let mut calls=0;public_page(None,20,|name,input|{if name=="eventConfigs" {calls+=1;}fixture(name,input)}).unwrap();assert_eq!(calls,1);
    }
    fn personal_fixture(name:&str,input:&[Token])->Result<Vec<Token>,String> {
        Ok(match name {
            "getCreatedEventCount"|"getInvitationCount"=>vec![uint("value0",1,64)],
            "getUserBetCount"=>vec![uint("value0",3,64)],
            "getUserPositionsPage"=>return Err(personal_history::BATCH_UNSUPPORTED.into()),
            "getCreatedEventIdsPage"|"getInvitationIdsPage"=>vec![Token::new("value0",TokenValue::Array(
                tvm_abi::ParamType::Uint(64),vec![TokenValue::Uint(AbiUint::new(if name=="getCreatedEventIdsPage"{3}else{5},64))]))],
            "getUserBetIdAt"=>vec![uint("value0",if tok_u64(input,"index")?==1 {102}else{101},64)],
            "getPosition"=>{
                let sold=tok_u64(input,"betId")?==102;
                vec![uint("eventId",if sold{2}else{4},64),uint("outcome",1,8),uint("amount",1,128),make_addr_token("owner",if sold{B}else{A})?]
            },
            "getEventMeta"=>{
                let mut data=fixture(name,input)?;
                if tok_u64(input,"eventId")?==5 {data.iter_mut().find(|t|t.name=="opponent").unwrap().value=make_addr_token("opponent",A)?.value;data.iter_mut().find(|t|t.name=="isPrivate").unwrap().value=TokenValue::Bool(true);}
                data
            },
            _=>return fixture(name,input),
        })
    }
    #[test]
    fn personal_index_reaches_old_created_invited_owned_and_sold_events_once() {
        let first=personal_page(A,None,2,personal_fixture).unwrap();
        assert_eq!(first.events.iter().map(|e|e.id).collect::<Vec<_>>(),vec![5,4]);assert_eq!(first.next_before,Some(4));
        assert_eq!(first.positions.len(),1);assert!(first.positions[0].owned);
        let second=personal_page(A,first.next_before,2,personal_fixture).unwrap();
        assert_eq!(second.events.iter().map(|e|e.id).collect::<Vec<_>>(),vec![3,2]);assert!(!second.has_more);
        assert_eq!(second.positions.len(),1);assert!(!second.positions[0].owned);
    }
    #[test]
    fn broken_personal_indexes_or_wrong_creator_do_not_return_partial_history() {
        for broken in ["getCreatedEventCount","getInvitationIdsPage","getUserBetCount","getUserBetIdAt","getPosition"] {
            assert!(personal_page(A,None,20,|name,input|if name==broken {Err("unavailable".into())}else{personal_fixture(name,input)}).is_err(),"{broken}");
        }
        assert!(personal_page(B,None,20,personal_fixture).is_err());
        assert!(personal_page(A,None,20,|name,input|if name=="getUserBetCount" {Ok(vec![uint("value0",10001,64)])}else{personal_fixture(name,input)}).is_err());
    }
    #[test]
    fn large_created_and_invited_indexes_use_100_id_batches_in_original_order() {
        for (count_name,page_name) in [("getCreatedEventCount","getCreatedEventIdsPage"),("getInvitationCount","getInvitationIdsPage")] {
            let mut calls=0;
            let ids=indexed_event_ids(A,count_name,page_name,&mut |name,input| {
                assert!(creation_receipt::same_address(&tok_address(input,"user")?,A));
                if name==count_name {return Ok(vec![uint("value0",100_000,64)]);}
                assert_eq!(name,page_name);calls+=1;
                let offset=tok_u64(input,"offset")?;let limit=tok_u8(input,"limit")?;
                assert_eq!(offset,(calls-1)*100);assert_eq!(limit,100);
                Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                    (offset+1..=offset+u64::from(limit)).map(|id|TokenValue::Uint(AbiUint::new(id as u128,64))).collect()))])
            }).unwrap();
            assert_eq!(calls,1000);assert_eq!(ids.len(),100_000);assert!(ids.contains(&1));assert!(ids.contains(&100_000));
        }
    }
    #[test]
    fn partial_final_index_batch_and_repeated_historical_ids_are_preserved() {
        let mut limits=Vec::new();
        let ids=indexed_event_ids(A,"count","page",&mut |name,input| {
            if name=="count" {return Ok(vec![uint("value0",205,64)]);}
            let limit=tok_u8(input,"limit")?;limits.push(limit);
            let offset=tok_u64(input,"offset")?;
            Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                (0..u64::from(limit)).map(|i|TokenValue::Uint(AbiUint::new(((offset+i)%2+1) as u128,64))).collect()))])
        }).unwrap();
        assert_eq!(limits,vec![100,100,5]);assert_eq!(ids.len(),2);
    }
    #[test]
    fn malformed_index_batches_fail_before_returning_any_personal_events() {
        for values in [vec![],vec![0],vec![9_007_199_254_740_992],vec![3,4]] {
            assert!(personal_page(A,None,20,|name,input| {
                if name=="getCreatedEventIdsPage" {return Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                    values.iter().map(|id|TokenValue::Uint(AbiUint::new(*id,64))).collect()))]);}
                if name=="getEventText" {panic!("Broken index must not reach event reads");}
                personal_fixture(name,input)
            }).is_err());
        }
        for count in [0,100001] {
            let result=indexed_event_ids(A,"count","page",&mut |name,_| {
                assert_eq!(name,"count");Ok(vec![uint("value0",count,64)])
            });
            if count==0 {assert!(result.unwrap().is_empty());}else{assert!(result.is_err());}
        }
    }
    #[test]
    fn public_page_reads_each_metadata_once_and_a_single_config_map() {
        let mut metas=0;let mut configs=0;
        let page=public_page(None,20,|name,input| {
            if name=="getEventMeta" {metas+=1;}if name=="eventConfigs" {configs+=1;}fixture(name,input)
        }).unwrap();
        assert_eq!(page.events.len(),20);assert_eq!(metas,20);assert_eq!(configs,1);
        // A fresh page must obtain its own config, not reuse a previous account.
        assert!(public_page(None,20,|name,input|if name=="eventConfigs" {Err("snapshot unavailable".into())}else{fixture(name,input)}).is_err());
    }
    #[test]
    fn personal_pages_recheck_ownership_in_each_new_snapshot() {
        let before=personal_page(A,None,20,personal_fixture).unwrap();
        assert_eq!(before.positions.iter().filter(|p|p.owned).count(),1);
        let after=personal_page(A,None,20,|name,input| {
            let mut data=personal_fixture(name,input)?;
            if name=="getPosition" {data.iter_mut().find(|t|t.name=="owner").unwrap().value=make_addr_token("owner",B)?.value;}
            Ok(data)
        }).unwrap();
        assert!(after.positions.iter().all(|p|!p.owned));assert_eq!(after.events.len(),before.events.len());
    }

    #[test]
    fn cached_personal_pages_reuse_only_index_reads_and_return_independent_positions() {
        let cache=index_cache::SnapshotCache::new();let key=index_cache::SnapshotKey::artificial(1,A);
        let mut first=cached_personal_page(A,None,2,key.clone(),&cache,personal_fixture).unwrap();
        first.positions[0].owned=false;
        let second=cached_personal_page(A,first.next_before,2,key.clone(),&cache,|name,input| {
            assert!(!["getCreatedEventCount","getCreatedEventIdsPage","getInvitationCount","getInvitationIdsPage","getUserBetCount","getUserBetIdAt","getPosition"].contains(&name));
            personal_fixture(name,input)
        }).unwrap();
        assert_eq!(second.events.iter().map(|e|e.id).collect::<Vec<_>>(),vec![3,2]);assert!(!second.positions[0].owned);
        let reread=cached_personal_page(A,None,2,key.clone(),&cache,personal_fixture).unwrap();assert!(reread.positions[0].owned);
        assert!(cached_personal_page(A,None,2,key,&cache,|name,input|if name=="getEventText"{Err("Fresh card unavailable".into())}else{personal_fixture(name,input)}).is_err());
    }
    #[test]
    fn cached_personal_index_changes_with_snapshot_and_wallet_and_rejects_wrong_key() {
        let cache=index_cache::SnapshotCache::new();
        assert!(cached_personal_page(A,None,20,index_cache::SnapshotKey::artificial(1,A),&cache,personal_fixture).unwrap().positions.iter().any(|p|p.owned));
        let fresh=cached_personal_page(A,None,20,index_cache::SnapshotKey::artificial(2,A),&cache,|name,input| {
            let mut data=personal_fixture(name,input)?;
            if name=="getPosition" {data.iter_mut().find(|t|t.name=="owner").unwrap().value=make_addr_token("owner",B)?.value;}
            Ok(data)
        }).unwrap();assert!(fresh.positions.iter().all(|p|!p.owned));
        let other=cached_personal_page(B,None,20,index_cache::SnapshotKey::artificial(2,B),&cache,|name,_| {
            assert!(["getCreatedEventCount","getInvitationCount","getUserBetCount"].contains(&name));Ok(vec![uint("value0",0,64)])
        }).unwrap();assert_eq!(other.wallet,B);assert!(other.events.is_empty());assert!(other.positions.is_empty());
        assert!(cached_personal_page(A,None,20,index_cache::SnapshotKey::artificial(2,B),&cache,|_,_|panic!("Wrong wallet must not read")).is_err());
    }
    #[test]
    fn ten_thousand_personal_positions_are_prepared_once_across_three_pages() {
        let cache=index_cache::SnapshotCache::new();let mut before=None;let mut ids=HashSet::new();let mut bet_reads=0;let mut position_reads=0;let mut count_reads=0;
        loop {
            let page=cached_personal_page(A,before,20,index_cache::SnapshotKey::artificial(1,A),&cache,|name,input| {
                match name {
                    "getCreatedEventCount"|"getInvitationCount"=>Ok(vec![uint("value0",0,64)]),
                    "getUserBetCount"=>{count_reads+=1;Ok(vec![uint("value0",10_000,64)])},
                    "getUserPositionsPage"=>Err(personal_history::BATCH_UNSUPPORTED.into()),
                    "getUserBetIdAt"=>{bet_reads+=1;Ok(vec![uint("value0",(tok_u64(input,"index")?+1) as u128,64)])},
                    "getPosition"=>{position_reads+=1;Ok(vec![uint("eventId",(tok_u64(input,"betId")?%45+1) as u128,64),uint("outcome",1,8),uint("amount",1,128),make_addr_token("owner",A)?])},
                    _=>fixture(name,input),
                }
            }).unwrap();
            for position in &page.positions {assert!(position.owned);assert!(ids.insert(position.bet_id));}
            before=page.next_before;if !page.has_more{break;}
        }
        assert_eq!(count_reads,1);assert_eq!(bet_reads,10_000);assert_eq!(position_reads,10_000);assert_eq!(ids.len(),10_000);
    }
    #[test]
    fn batched_history_is_cached_by_snapshot_and_new_owner_is_rechecked() {
        let cache=index_cache::SnapshotCache::new();let mut batch_calls=0;
        let mut read_page=|snapshot,before,owner|cached_personal_page(A,before,20,index_cache::SnapshotKey::artificial(snapshot,A),&cache,|name,input| {
            if name=="getCreatedEventCount" || name=="getInvitationCount" {return Ok(vec![uint("value0",0,64)]);}
            if name=="getUserBetCount" {return Ok(vec![uint("value0",45,64)]);}
            if name=="getUserPositionsPage" {
                batch_calls+=1;
                return Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Tuple(vec![]),
                    (1..=45).map(|id|TokenValue::Tuple(vec![uint("betId",id,64),uint("eventId",id,64),
                        uint("outcome",1,8),uint("amount",9_007_199_254_740_993,128),make_addr_token("owner",owner).unwrap()])).collect()))]);
            }
            assert!(!["getUserBetIdAt","getPosition"].contains(&name));
            fixture(name,input)
        });
        let first=read_page(1,None,A).unwrap();assert!(first.positions.iter().all(|p|p.owned));
        let next=read_page(1,first.next_before,A).unwrap();assert_eq!(next.events.len(),20);
        let fresh=read_page(2,None,B).unwrap();assert!(fresh.positions.iter().all(|p|!p.owned));
        assert_eq!(batch_calls,2);
    }
    #[test]
    fn failed_new_personal_snapshot_never_falls_back_to_saved_positions() {
        let cache=index_cache::SnapshotCache::new();cached_personal_page(A,None,2,index_cache::SnapshotKey::artificial(1,A),&cache,personal_fixture).unwrap();
        let mut attempts=0;
        for _ in 0..2 {
            assert!(cached_personal_page(A,None,2,index_cache::SnapshotKey::artificial(2,A),&cache,|name,input| {
                if name=="getUserBetIdAt" {attempts+=1;return Err("Missing index entry".into());}personal_fixture(name,input)
            }).is_err());
        }
        assert_eq!(attempts,2);
        assert!(cached_personal_page(A,Some(0),20,index_cache::SnapshotKey::artificial(1,A),&cache,|_,_|panic!()).is_err());
    }

    #[test]
    fn invitation_pages_validate_count_and_never_assume_empty_on_failed_decode() {
        let get=|name:&str,_:&[Token]|Ok(if name=="getInvitationCount" {vec![uint("value0",51,64)]}else{
            vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),vec![TokenValue::Uint(AbiUint::new(73,64))]))]
        });
        assert_eq!(invitation_page(A,50,50,get).unwrap().ids,vec![73]);
        assert!(invitation_page(A,0,50,get).is_err());
        assert!(invitation_page(A,0,50,|_,_|Ok(vec![])).is_err());
    }
}
