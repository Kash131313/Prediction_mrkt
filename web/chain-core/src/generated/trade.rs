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
