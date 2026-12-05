//! Strict read-only trading views from one PM5 account snapshot.
use super::*;
use sha2::{Digest, Sha256};

const MAX_INDEX: u64 = 10_000;
const MAX_ID: u64 = 9_007_199_254_740_991;
const INDEX_CHANGED: &str = "SECONDARY_INDEX_CHANGED";
fn valid_id(id: u64) -> Result<(), String> {
    if id == 0 || id > MAX_ID { return Err("Invalid trading ID".into()); }
    Ok(())
}
fn bet_input(id: u64) -> [Token; 1] {
    [Token::new("betId", TokenValue::Uint(AbiUint::new(id as u128, 64)))]
}

#[derive(Clone)]
struct TradeEvent {
    title: String, status: u8, deadline: u32, creator: String, opponent: String,
    private: bool, token: u32, outcomes: Vec<String>,
}
struct Reader<G> {
    get: G, events: HashMap<u64, TradeEvent>, configs: Option<Vec<Token>>,
    positions: HashMap<u64, Vec<Token>>,
}
impl<G: FnMut(&str, &[Token]) -> Result<Vec<Token>, String>> Reader<G> {
    fn new(get: G) -> Self { Self { get, events: HashMap::new(), configs: None, positions: HashMap::new() } }
    fn event(&mut self, id: u64) -> Result<TradeEvent, String> {
        valid_id(id)?;
        if let Some(event) = self.events.get(&id) { return Ok(event.clone()); }
        let input = [event_id_token(id)];
        let meta = (self.get)("getEventMeta", &input)?;
        let text = (self.get)("getEventText", &input)?;
        let status = tok_u8(&meta, "status")?;
        if !(1..=7).contains(&status) || tok_u8(&meta, "outcomeCount")? != 2 { return Err("Invalid trading event".into()); }
        let token = event_token_from_getter(&(self.get)("getEventToken", &input)?)?;
        let mut outcomes = Vec::new();
        for index in 1..=2 {
            let input = [event_id_token(id), Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(index, 8)))];
            outcomes.push(tok_string(&(self.get)("getOutcomeName", &input)?, "value0")?);
        }
        let event = TradeEvent { title: tok_string(&text, "title")?, status, deadline: tok_u32(&meta, "deadline")?,
            creator: tok_address(&meta, "creator")?, opponent: tok_address(&meta, "opponent")?,
            private: tok_bool(&meta, "isPrivate")?, token, outcomes };
        self.events.insert(id, event.clone());
        Ok(event)
    }
    fn position_tokens(&mut self, id: u64) -> Result<Vec<Token>, String> {
        valid_id(id)?;
        if let Some(tokens) = self.positions.get(&id) { return Ok(tokens.clone()); }
        let tokens = (self.get)("getPosition", &bet_input(id))?;
        self.positions.insert(id, tokens.clone());
        Ok(tokens)
    }
    fn position(&mut self, id: u64) -> Result<PositionData, String> {
        let tokens = self.position_tokens(id)?;
        let event_id = tok_u64(&tokens, "eventId")?;
        let event = self.event(event_id)?;
        let outcome = tok_u8(&tokens, "outcome")?;
        let pool = tok_u8(&tokens, "poolKind")?;
        let amount = tok_u128(&tokens, "amount")?;
        let listed = tok_bool(&tokens, "listed")?;
        let claimed = tok_bool(&tokens, "claimed")?;
        let price = tok_u128(&tokens, "askPrice")?;
        if !(1..=2).contains(&outcome) || !(1..=2).contains(&pool) || amount == 0
            || (listed && (claimed || pool != 2 || price == 0)) || (!listed && price != 0) {
            return Err("Invalid trading position".into());
        }
        Ok(PositionData { bet_id: id, event_id, event_title: event.title, event_status_code: event.status,
            event_deadline: event.deadline, owner: tok_address(&tokens, "owner")?, outcome_index: outcome,
            outcome_label: event.outcomes[usize::from(outcome - 1)].clone(), pool_kind: pool, claimed, listed,
            amount_nano: amount.to_string(), ask_price_nano: price.to_string(), event_creator: event.creator,
            event_opponent: event.opponent, event_is_private: event.private, bet_token: event.token })
    }
    fn config(&mut self, event_id: u64) -> Result<SecondaryConfig, String> {
        valid_id(event_id)?;
        if self.configs.is_none() { self.configs = Some((self.get)("eventConfigs", &[])?); }
        let fields = claims::map_fields(self.configs.as_ref().unwrap(), "eventConfigs", event_id)?;
        let fee = tok_u128(&fields, "secondaryListingFee")?;
        let percent = tok_u8(&fields, "secondarySalePercent")?;
        if percent > 100 { return Err("Invalid sale fee".into()); }
        // Current PM5 source fixes SECONDARY_ENABLED=true; config key 39 is obsolete.
        Ok(SecondaryConfig { enabled: true, listing_fee_nano: fee.to_string(), sale_percent: percent })
    }
    fn listing(&mut self, id: u64) -> Result<ListingData, String> {
        valid_id(id)?;
        let tokens = (self.get)("getListing", &bet_input(id))?;
        let position = self.position(id)?;
        let event_id = tok_u64(&tokens, "eventId")?;
        let seller = tok_address(&tokens, "seller")?;
        let active = tok_bool(&tokens, "active")?;
        let price = tok_u128(&tokens, "price")?;
        if event_id != position.event_id || !active || !position.listed || price == 0
            || price.to_string() != position.ask_price_nano
            || !creation_receipt::same_address(&seller, &position.owner) {
            return Err("Inconsistent active listing".into());
        }
        let config = self.config(event_id)?;
        Ok(ListingData { bet_id: id, event_id, event_title: position.event_title,
            event_status_code: position.event_status_code, event_deadline: position.event_deadline,
            seller, price_nano: price.to_string(), active, created_at: tok_u32(&tokens, "createdAt")?,
            outcome_index: position.outcome_index, outcome_label: position.outcome_label,
            amount_nano: position.amount_nano, listing_fee_nano: config.listing_fee_nano,
            sale_percent: config.sale_percent, event_creator: position.event_creator,
            event_opponent: position.event_opponent, event_is_private: position.event_is_private, bet_token: position.bet_token })
    }
}

pub(super) fn active_ids(mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<Vec<u64>, String> {
    let total = tok_u64(&get("getActiveListingCount", &[])?, "value0")?;
    if total > MAX_INDEX { return Err("Trading index exceeds the current view limit".into()); }
    let mut ids = Vec::new();
    let mut seen = HashSet::new();
    while (ids.len() as u64) < total {
        let offset = ids.len() as u64;
        let limit = (total - offset).min(100);
        let input = [Token::new("offset", TokenValue::Uint(AbiUint::new(offset as u128, 64))),
            Token::new("limit", TokenValue::Uint(AbiUint::new(limit as u128, 8)))];
        let page = tok_array_u64(&get("getActiveListingIdsPage", &input)?, "value0")?;
        if page.len() as u64 != limit { return Err("Incomplete trading index".into()); }
        for id in page { valid_id(id)?; if !seen.insert(id) { return Err("Repeated trading index entry".into()); } ids.push(id); }
    }
    Ok(ids)
}
fn revision(ids: &[u64]) -> String {
    let mut digest = Sha256::new();
    digest.update(b"PM5-active-listings-v1");
    digest.update((ids.len() as u64).to_be_bytes());
    for id in ids { digest.update(id.to_be_bytes()); }
    hex::encode(digest.finalize())
}
fn validate_listing_page(offset: u64, limit: u8, expected: Option<&str>) -> Result<(),String> {
    if limit == 0 || limit > 50 || offset > MAX_INDEX || (offset > 0 && expected.is_none()) {
        return Err("Invalid trading page".into());
    }
    Ok(())
}
fn page_from_index(offset: u64, limit: u8, expected: Option<&str>, ids: &[u64],
    get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<ListingPage,String> {
    let mut reader = Reader::new(get);
    let index_revision = revision(ids);
    if expected.is_some_and(|expected| expected != index_revision) { return Err(INDEX_CHANGED.into()); }
    let total = ids.len() as u64;
    if offset > total { return Err(INDEX_CHANGED.into()); }
    let end = (offset + u64::from(limit)).min(total);
    let mut listings = Vec::new();
    for id in &ids[offset as usize..end as usize] { listings.push(reader.listing(*id)?); }
    Ok(ListingPage { listings, total, index_revision, next_offset: (end < total).then_some(end) })
}
#[cfg(test)]
pub(super) fn page(offset: u64, limit: u8, expected: Option<&str>,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<ListingPage,String> {
    validate_listing_page(offset,limit,expected)?;
    let ids = active_ids(&mut get)?;
    page_from_index(offset,limit,expected,&ids,get)
}
pub(super) fn cached_page(offset: u64, limit: u8, expected: Option<&str>,
    key: index_cache::SnapshotKey, cache: &index_cache::SnapshotCache<Vec<u64>>,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<ListingPage,String> {
    validate_listing_page(offset,limit,expected)?;
    if !key.matches_wallet("") { return Err("Invalid public index key".into()); }
    let ids = cache.read(key,||active_ids(&mut get))?;
    // Revision checks and every selected listing/owner/price/fee are still read.
    page_from_index(offset,limit,expected,&ids,get)
}
#[cfg(test)]
pub(super) fn read_position(id: u64, get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<PositionData, String> {
    Reader::new(get).position(id)
}
pub(super) fn read_listing(id: u64, get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<ListingData, String> {
    Reader::new(get).listing(id)
}
pub(super) fn read_config(id: u64, get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<SecondaryConfig, String> {
    Reader::new(get).config(id)
}
pub(super) fn user_positions(wallet: &str, mine: bool,
    get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>) -> Result<Vec<PositionData>, String> {
    let canonical = crate::blockchain::to_legacy_address(wallet);
    let mut reader = Reader::new(get);
    let ids = ownership::position_ids_from_snapshot(wallet, mine, |name, input| {
        if name == "getPosition" { reader.position_tokens(tok_u64(input, "betId")?) } else { (reader.get)(name, input) }
    })?;
    let mut positions = Vec::new();
    for id in ids {
        let position = reader.position(id)?;
        if creation_receipt::same_address(&position.owner, &canonical) != mine { return Err("Position ownership changed inside snapshot".into()); }
        positions.push(position);
    }
    Ok(positions)
}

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

#[cfg(test)]
mod tests {
    use super::*;
    const A: &str = "0:1111111111111111111111111111111111111111111111111111111111111111";
    const B: &str = "0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(n: &str, v: u128, bits: usize) -> Token { Token::new(n, TokenValue::Uint(AbiUint::new(v,bits))) }
    fn boolean(n: &str, v: bool) -> Token { Token::new(n, TokenValue::Bool(v)) }
    fn string(n: &str, v: &str) -> Token { Token::new(n, TokenValue::String(v.into())) }
    fn fixture(name: &str, input: &[Token]) -> Result<Vec<Token>,String> {
        Ok(match name {
            "getActiveListingCount" => vec![uint("value0",60,64)],
            "getActiveListingIdsPage" => {
                let offset=tok_u64(input,"offset")?;let limit=tok_u8(input,"limit")?;
                vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                    (offset+1..=(offset+u64::from(limit)).min(60)).map(|i|TokenValue::Uint(AbiUint::new(i as u128,64))).collect()))]
            },
            "getListing" => vec![uint("eventId",1,64),make_addr_token("seller",A)?,uint("price",9_007_199_254_740_993,128),boolean("active",true),uint("createdAt",100,32)],
            "getPosition" => vec![uint("eventId",1,64),make_addr_token("owner",A)?,uint("outcome",1,8),uint("poolKind",2,8),boolean("claimed",false),boolean("listed",true),uint("amount",1,128),uint("askPrice",9_007_199_254_740_993,128)],
            "getEventMeta" => vec![make_addr_token("creator",B)?,make_addr_token("opponent",B)?,uint("status",1,8),uint("outcomeCount",2,8),uint("deadline",200,32),boolean("isPrivate",false)],
            "getEventText" => vec![string("title","Event")],
            "getEventToken" => vec![uint("value0",3,32)],
            "getOutcomeName" => vec![string("value0","Yes")],
            "eventConfigs" => vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("1".into(),TokenValue::Tuple(vec![uint("secondaryListingFee",u128::MAX,128),uint("secondarySalePercent",2,8)]))].into_iter().collect()))],
            "getUserBetCount" => vec![uint("value0",3,64)],
            "getUserBetIdAt" => vec![uint("value0",if tok_u64(input,"index")?==1 {2}else{1},64)],
            _ => return Err(format!("Unexpected getter {name}")),
        })
    }
    fn change(data:&mut Vec<Token>,token:Token) { data.retain(|old|old.name!=token.name);data.push(token); }
    #[test]
    fn pages_reach_all_sixty_offers_and_preserve_exact_currency_price_fee() {
        let mut offset=0;let mut expected=None;let mut ids=Vec::new();
        loop {
            let p=page(offset,20,expected.as_deref(),fixture).unwrap();
            assert_eq!(p.total,60);assert_eq!(p.listings[0].price_nano,"9007199254740993");
            assert_eq!(p.listings[0].listing_fee_nano,u128::MAX.to_string());assert_eq!(p.listings[0].bet_token,3);
            ids.extend(p.listings.iter().map(|l|l.bet_id));expected=Some(p.index_revision);
            if let Some(next)=p.next_offset {offset=next;} else {break;}
        }
        assert_eq!(ids,(1..=60).collect::<Vec<_>>());
    }
    #[test]
    fn cached_listing_pages_reuse_the_index_but_read_each_price_and_owner() {
        let cache=index_cache::SnapshotCache::new();let mut offset=0;let mut expected=None;let mut index_reads=0;let mut count_reads=0;let mut listing_reads=0;let mut position_reads=0;
        loop {
            let p=cached_page(offset,20,expected.as_deref(),index_cache::SnapshotKey::artificial(1,""),&cache,|name,input| {
                match name {"getActiveListingCount"=>count_reads+=1,"getActiveListingIdsPage"=>index_reads+=1,"getListing"=>listing_reads+=1,"getPosition"=>position_reads+=1,_=>{}}
                fixture(name,input)
            }).unwrap();expected=Some(p.index_revision);
            if let Some(next)=p.next_offset{offset=next;}else{break;}
        }
        assert_eq!(count_reads,1);assert_eq!(index_reads,1);assert_eq!(listing_reads,60);assert_eq!(position_reads,60);
        assert!(cached_page(0,20,None,index_cache::SnapshotKey::artificial(1,""),&cache,|name,input|if name=="getListing"{Err("Fresh price unavailable".into())}else{fixture(name,input)}).is_err());
    }
    #[test]
    fn ten_thousand_active_ids_require_one_hundred_batches_only_once_for_three_pages() {
        let cache=index_cache::SnapshotCache::new();let mut expected=None;let mut count_reads=0;let mut index_reads=0;
        for offset in [0,20,40] {
            let page=cached_page(offset,20,expected.as_deref(),index_cache::SnapshotKey::artificial(1,""),&cache,|name,input| {
                if name=="getActiveListingCount" {count_reads+=1;return Ok(vec![uint("value0",10_000,64)]);}
                if name=="getActiveListingIdsPage" {
                    index_reads+=1;let offset=tok_u64(input,"offset")?;let limit=tok_u8(input,"limit")?;
                    return Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),
                        (offset+1..=offset+u64::from(limit)).map(|id|TokenValue::Uint(AbiUint::new(id as u128,64))).collect()))]);
                }
                fixture(name,input)
            }).unwrap();assert_eq!(page.total,10_000);assert_eq!(page.listings[0].bet_id,offset+1);expected=Some(page.index_revision);
        }
        assert_eq!(count_reads,1);assert_eq!(index_reads,100);
    }

    #[test]
    fn a_new_snapshot_with_reordered_ids_still_requires_refresh_with_a_cached_index() {
        let cache=index_cache::SnapshotCache::new();let first=cached_page(0,20,None,index_cache::SnapshotKey::artificial(1,""),&cache,fixture).unwrap();
        let error=cached_page(20,20,Some(&first.index_revision),index_cache::SnapshotKey::artificial(2,""),&cache,|name,input| {
            let mut data=fixture(name,input)?;
            if name=="getActiveListingIdsPage" {
                if let TokenValue::Array(_,values)=&mut data[0].value {values.swap(0,1);}
            }
            if name=="getListing" {panic!("Changed revision must not read a payable listing");}
            Ok(data)
        }).unwrap_err();assert_eq!(error,INDEX_CHANGED);
    }
    #[test]
    fn changed_prices_and_fees_are_read_even_when_ids_match_the_previous_revision() {
        let cache=index_cache::SnapshotCache::new();let first=cached_page(0,1,None,index_cache::SnapshotKey::artificial(1,""),&cache,fixture).unwrap();
        let fresh=cached_page(0,1,Some(&first.index_revision),index_cache::SnapshotKey::artificial(2,""),&cache,|name,input| {
            let mut data=fixture(name,input)?;
            if name=="getListing" {change(&mut data,uint("price",7,128));}
            if name=="getPosition" {change(&mut data,uint("askPrice",7,128));}
            if name=="eventConfigs" {
                if let TokenValue::Map(_,_,values)=&mut data[0].value {
                    if let Some(TokenValue::Tuple(fields))=values.get_mut("1") {change(fields,uint("secondarySalePercent",9,8));}
                }
            }
            Ok(data)
        }).unwrap();assert_eq!(fresh.index_revision,first.index_revision);assert_eq!(fresh.listings[0].price_nano,"7");assert_eq!(fresh.listings[0].sale_percent,9);
    }
    #[test]
    fn malformed_new_active_index_is_not_saved_or_replaced_by_old_ids() {
        let cache=index_cache::SnapshotCache::new();cached_page(0,20,None,index_cache::SnapshotKey::artificial(1,""),&cache,fixture).unwrap();let mut reads=0;
        for _ in 0..2 {
            assert!(cached_page(0,20,None,index_cache::SnapshotKey::artificial(2,""),&cache,|name,input| {
                let mut data=fixture(name,input)?;
                if name=="getActiveListingIdsPage" {reads+=1;if let TokenValue::Array(_,values)=&mut data[0].value{values.pop();}}
                Ok(data)
            }).is_err());
        }
        assert_eq!(reads,2);
        assert!(cached_page(0,20,None,index_cache::SnapshotKey::artificial(1,"A"),&cache,|_,_|panic!("Invalid key")).is_err());
    }

    #[test]
    fn same_count_reordering_addition_removal_or_replacement_cannot_shift_next_page_silently() {
        let first=page(0,20,None,fixture).unwrap();
        for replacement in [vec![2,1],vec![61,2]] {
            let error=page(20,20,Some(&first.index_revision),|name,input|{
                let mut data=fixture(name,input)?;
                if name=="getActiveListingIdsPage" {
                    let TokenValue::Array(_,ref mut entries)=data[0].value else {panic!()};
                    entries[0]=TokenValue::Uint(AbiUint::new(replacement[0],64));entries[1]=TokenValue::Uint(AbiUint::new(replacement[1],64));
                }
                Ok(data)
            }).unwrap_err();assert_eq!(error,INDEX_CHANGED);
        }
        assert_eq!(revision(&[1,2]),revision(&[1,2]));assert_ne!(revision(&[1,2]),revision(&[1,2,3]));assert_ne!(revision(&[1,2]),revision(&[1]));
    }
    #[test]
    fn empty_missing_partial_and_repeated_indexes_are_not_confused() {
        let p=page(0,20,None,|name,_|if name=="getActiveListingCount" {Ok(vec![uint("value0",0,64)])} else {panic!()}).unwrap();
        assert!(p.listings.is_empty());assert_eq!(p.next_offset,None);
        assert!(page(0,20,None,|_,_|Ok(vec![])).is_err());
        for entries in [vec![],vec![1;60]] {
            assert!(page(0,20,None,|name,input|if name=="getActiveListingIdsPage" {
                Ok(vec![Token::new("value0",TokenValue::Array(tvm_abi::ParamType::Uint(64),entries.iter().map(|v|TokenValue::Uint(AbiUint::new(*v,64))).collect()))])
            } else {fixture(name,input)}).is_err());
        }
    }
    #[test]
    fn one_missing_or_inconsistent_offer_fails_entire_page_without_fake_zeroes() {
        for missing in ["getListing","getPosition","getEventMeta","getEventText","getEventToken","getOutcomeName","eventConfigs"] {
            assert!(page(0,20,None,|name,input|if name==missing {Err("unavailable".into())}else{fixture(name,input)}).is_err());
        }
        for token in [boolean("active",false),uint("price",0,128),uint("price",42,128),uint("eventId",2,64),make_addr_token("seller",B).unwrap()] {
            assert!(page(0,20,None,|name,input|{let mut data=fixture(name,input)?;if name=="getListing" {change(&mut data,token.clone());}Ok(data)}).is_err());
        }
    }
    #[test]
    fn position_fields_currency_and_terminal_listing_are_validated_without_guesses() {
        for field in ["owner","outcome","poolKind","claimed","listed","amount","askPrice"] {
            assert!(read_position(1,|name,input|{let mut data=fixture(name,input)?;if name=="getPosition" {data.retain(|t|t.name!=field);}Ok(data)}).is_err());
        }
        for status in 1..=7 {
            let p=page(0,20,None,|name,input|{let mut data=fixture(name,input)?;if name=="getEventMeta" {change(&mut data,uint("status",status,8));}Ok(data)}).unwrap();
            assert_eq!(p.listings.len(),20);assert_eq!(p.listings[0].event_status_code,status as u8);
        }
        for token in [1,2,3] { assert_eq!(read_position(1,|name,input|if name=="getEventToken" {Ok(vec![uint("value0",token,32)])}else{fixture(name,input)}).unwrap().bet_token,token as u32); }
        assert!(read_position(1,|name,input|if name=="getEventToken" {Ok(vec![uint("value0",4,32)])}else{fixture(name,input)}).is_err());
    }
    #[test]
    fn owned_and_sold_history_uses_one_snapshot_deduplicates_and_caches_events_and_positions() {
        let mut reads=HashMap::new();
        let owned=user_positions(A,true,|name,input|{
            *reads.entry((name.to_owned(),if name=="getPosition" {tok_u64(input,"betId")?}else{0})).or_insert(0)+=1;
            let mut data=fixture(name,input)?;if name=="getPosition" && tok_u64(input,"betId")?==2 {change(&mut data,make_addr_token("owner",B)?);}Ok(data)
        }).unwrap();
        assert_eq!(owned.len(),1);assert_eq!(owned[0].bet_id,1);
        assert_eq!(reads[&("getPosition".into(),1)],1);assert_eq!(reads[&("getPosition".into(),2)],1);assert_eq!(reads[&("getEventText".into(),0)],1);
        let sold=user_positions(A,false,|name,input|{let mut data=fixture(name,input)?;if name=="getPosition" && tok_u64(input,"betId")?==2 {change(&mut data,make_addr_token("owner",B)?);}Ok(data)}).unwrap();
        assert_eq!(sold.len(),1);assert_eq!(sold[0].bet_id,2);
        assert!(user_positions("invalid",true,fixture).is_err());
    }
    #[test]
    fn event_config_is_mandatory_and_obsolete_global_key_cannot_override_it() {
        let q=read_config(1,fixture).unwrap();assert!(q.enabled);assert_eq!(q.sale_percent,2);
        assert!(read_config(1,|_,_|Ok(vec![])).is_err());
        assert!(read_config(0,fixture).is_err());
        assert!(read_config(1,|name,input|{let mut data=fixture(name,input)?;
            if name=="eventConfigs" {let TokenValue::Map(_,_,ref mut map)=data[0].value else {panic!()};let TokenValue::Tuple(ref mut fields)=map.get_mut("1").unwrap() else {panic!()};change(fields,uint("secondarySalePercent",101,8));}Ok(data)
        }).is_err());
        let mut configs=0;page(0,20,None,|name,input|{if name=="eventConfigs" {configs+=1;}fixture(name,input)}).unwrap();assert_eq!(configs,1);
    }
    #[test]
    fn limits_and_unbound_continuations_fail_explicitly() {
        for (offset,limit,expected) in [(0,0,None),(0,51,None),(20,20,None),(10001,20,Some("invalid"))] { assert!(page(offset,limit,expected,fixture).is_err()); }
        assert!(active_ids(|_,_|Ok(vec![uint("value0",10001,64)])).is_err());
    }
    fn history_fixture(count:u64,name:&str,input:&[Token])->Result<Vec<Token>,String> {
        match name {
            "getUserBetCount"=>Ok(vec![uint("value0",count as u128,64)]),
            "getUserBetIdAt"=>Ok(vec![uint("value0",(tok_u64(input,"index")?+1) as u128,64)]),
            _=>fixture(name,input),
        }
    }
    #[test]
    fn large_history_reads_only_twenty_entries_and_positions_not_the_entire_index() {
        let mut ids=0;let mut positions=0;let mut events=0;
        let page=positions_page(A,false,None,None,20,|name,input|{
            if name=="getUserBetIdAt" {ids+=1;}if name=="getPosition" {positions+=1;}if name=="getEventText" {events+=1;}
            history_fixture(200_000,name,input)
        }).unwrap();
        assert_eq!((ids,positions,events),(20,20,1));assert_eq!(page.history_total,200_000);
        assert_eq!(page.scanned,20);assert_eq!(page.next_before,Some(199_980));assert_eq!(page.positions[0].bet_id,200_000);
    }
    #[test]
    fn history_cursor_reaches_old_positions_while_new_purchases_append_to_the_head() {
        let mut before=None;let mut bound=None;let mut scanned=0;let mut ids=Vec::new();
        loop {
            let page=positions_page(A,false,before,bound,20,|name,input|history_fixture(if bound.is_none(){63}else{64},name,input)).unwrap();
            scanned+=page.checked_ids.len();ids.extend(page.positions.iter().map(|p|p.bet_id));
            assert_eq!(page.history_total,63);assert_eq!(page.scanned,63-page.next_before.unwrap_or(0));
            before=page.next_before;bound=Some(page.history_total);if before.is_none(){break;}
        }
        assert_eq!(scanned,63);assert_eq!(ids,(1..=63).rev().collect::<Vec<_>>());
    }
    #[test]
    fn repurchase_duplicates_are_deduplicated_and_only_current_ownership_is_selected() {
        let history=[1,2,1];let mut reads=0;
        let page=positions_page(A,false,None,None,20,|name,input|{
            if name=="getUserBetIdAt" {return Ok(vec![uint("value0",history[tok_u64(input,"index")? as usize],64)]);}
            let mut data=fixture(name,input)?;
            if name=="getPosition" {reads+=1;if tok_u64(input,"betId")?==2 {change(&mut data,make_addr_token("owner",B)?);}}
            Ok(data)
        }).unwrap();
        assert_eq!(reads,2);assert_eq!(page.checked_ids,vec![1,2]);assert_eq!(page.positions.len(),1);assert_eq!(page.positions[0].bet_id,1);
        let sold=positions_page(B,true,None,None,20,fixture).unwrap();assert_eq!(sold.positions.len(),2);
    }
    #[test]
    fn empty_selected_page_still_advances_and_skips_unneeded_event_details() {
        let mut details=0;
        let page=positions_page(A,true,None,None,20,|name,input|{if name=="getEventText" {details+=1;}history_fixture(60,name,input)}).unwrap();
        assert!(page.positions.is_empty());assert_eq!(page.checked_ids.len(),20);assert_eq!(page.next_before,Some(40));assert_eq!(details,0);
        let empty=positions_page(A,true,None,None,20,|name,input|history_fixture(0,name,input)).unwrap();
        assert_eq!(empty.scanned,0);assert_eq!(empty.next_before,None);assert!(empty.checked_ids.is_empty());
    }
    #[test]
    fn malformed_or_incomplete_position_page_cannot_publish_partial_history() {
        for missing in ["getUserBetCount","getUserBetIdAt","getPosition","getEventText"] {
            assert!(positions_page(A,false,None,None,20,|name,input|if name==missing {Ok(vec![])}else{history_fixture(60,name,input)}).is_err());
        }
        assert!(positions_page(A,false,None,None,20,|name,input|if name=="getUserBetIdAt" {Ok(vec![uint("value0",0,64)])}else{history_fixture(60,name,input)}).is_err());
        assert!(positions_page(A,false,None,None,20,|name,input|if name=="getPosition" {let mut data=fixture(name,input)?;data.retain(|t|t.name!="owner");Ok(data)}else{history_fixture(60,name,input)}).is_err());
    }
    #[test]
    fn invalid_wallet_shrinking_history_unbound_cursor_and_index_limits_fail_explicitly() {
        assert!(positions_page("invalid",false,None,None,20,|_,_|panic!("must not read")).is_err());
        for (before,total,limit) in [(None,None,0),(None,None,51),(Some(1),None,20),(None,Some(1),20),(Some(0),Some(60),20),(Some(61),Some(60),20)] {
            assert!(positions_page(A,false,before,total,limit,fixture).is_err());
        }
        assert_eq!(positions_page(A,false,Some(40),Some(60),20,|name,input|history_fixture(59,name,input)).unwrap_err(),"POSITION_HISTORY_CHANGED");
        assert!(positions_page(A,false,None,None,20,|name,input|history_fixture(u64::from(u32::MAX)+1,name,input)).is_err());
    }
}

pub(super) fn history_position(id:u64,get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<PositionData,String>{Reader::new(get).position(id)}
