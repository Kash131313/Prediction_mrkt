//! Read-only payout quotes from one immutable PM snapshot. Never sends a message.
use super::*;

#[derive(Clone, Debug, Serialize)]
pub struct ClaimPosition { pub bet_id: u64, pub amount: String }
#[derive(Clone, Debug, Serialize)]
pub struct ClaimQuote {
    pub event_id: u64,
    pub bet_token: u32,
    pub total_amount: String,
    pub positions: Vec<ClaimPosition>,
}

struct Settlement {
    status: u8, private: bool, refund_mode: u8, pay_winners: bool, refund_public: bool,
    winner: u8, private_pool: u128, public_pool: u128, total_pool: u128,
    platform_percent: u8, creator_percent: u8, private_winner_pool: u128,
    public_winner_pool: u128, timeout_reward: u128, timeout_creator_stake: u128,
}

fn mul_div(a: u128, b: u128, denominator: u128) -> Result<u128, String> {
    if denominator == 0 { return Err("Zero payout denominator".into()); }
    // Solidity widens to uint256 BEFORE multiplication, then truncates division.
    ((num_bigint::BigUint::from(a) * num_bigint::BigUint::from(b)) / num_bigint::BigUint::from(denominator))
        .to_u128().ok_or_else(|| "Payout exceeds uint128".into())
}

fn payout(s: &Settlement, amount: u128, outcome: u8, pool: u8) -> Result<u128, String> {
    if amount == 0 { return Ok(0); }
    if s.status == 6 {
        let bonus = if !s.private && s.refund_mode == 1 && s.total_pool > 0 && s.timeout_reward > 0 {
            let eligible_pool = s.total_pool.checked_sub(s.timeout_creator_stake).ok_or("Invalid creator stake")?;
            mul_div(amount, s.timeout_reward, eligible_pool)?
        } else { 0 };
        return amount.checked_add(bonus).ok_or_else(|| "Refund exceeds uint128".into());
    }
    if s.status != 5 || !s.pay_winners { return Ok(0); }
    if pool == 1 && outcome == s.winner {
        if s.private_winner_pool == 0 { return Ok(0); }
        let fee = mul_div(s.private_pool, s.platform_percent as u128, 100)?;
        let net = s.private_pool.checked_sub(fee).ok_or("Invalid private pool fee")?;
        return mul_div(amount, net, s.private_winner_pool);
    }
    if pool == 2 && s.refund_public { return Ok(amount); }
    if pool == 2 && outcome == s.winner {
        if s.public_winner_pool == 0 { return Ok(0); }
        let platform = mul_div(s.public_pool, s.platform_percent as u128, 100)?;
        let creator = mul_div(s.public_pool, s.creator_percent as u128, 100)?;
        let net = s.public_pool.checked_sub(platform).and_then(|n| n.checked_sub(creator))
            .ok_or("Invalid public pool fees")?;
        return mul_div(amount, net, s.public_winner_pool);
    }
    Ok(0)
}

pub(super) fn map_fields(tokens: &[Token], name: &str, id: u64) -> Result<Vec<Token>, String> {
    let map = tokens.iter().find(|t| t.name == name).ok_or("Missing payout map")?;
    let TokenValue::Map(_, _, values) = &map.value else { return Err("Invalid payout map".into()); };
    match values.get(&id.to_string()) {
        Some(TokenValue::Tuple(fields)) => Ok(fields.clone()),
        _ => Err("Missing event settlement data".into()),
    }
}

pub(super) fn quote_from_snapshot(
    event_id: u64, wallet: &str,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<ClaimQuote, String> {
    if event_id == 0 { return Err("Invalid event".into()); }
    let canonical_wallet = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical_wallet) { return Err("Invalid payout wallet".into()); }
    let wallet = canonical_wallet.as_str();
    let event_input = [event_id_token(event_id)];
    let event = map_fields(&get("events", &[])?, "events", event_id)?;
    let token = tok_u32(&get("getEventToken", &event_input)?, "value0")?;
    token_id_str(token)?;
    let mut quote = ClaimQuote {event_id, bet_token: token, total_amount: "0".into(), positions: vec![]};
    let status = tok_u8(&event, "status")?;
    if ![5,6].contains(&status) { return Ok(quote); }
    let mut settlement = Settlement {
        status, private: tok_bool(&event,"isPrivate")?, refund_mode: tok_u8(&event,"refundMode")?,
        pay_winners: tok_bool(&event,"payWinnersEnabled")?, refund_public: tok_bool(&event,"refundPublicPool")?,
        winner: tok_u8(&event,"winner")?, private_pool: tok_u128(&event,"privatePool")?,
        public_pool: tok_u128(&event,"publicPool")?, total_pool: tok_u128(&event,"totalPool")?,
        creator_percent: tok_u8(&event,"creatorFeePercent")?, platform_percent: 0,
        private_winner_pool: 0, public_winner_pool: 0, timeout_reward: 0, timeout_creator_stake: 0,
    };
    if status == 5 && !settlement.pay_winners { return Ok(quote); }
    if status == 5 {
        let config = map_fields(&get("eventConfigs", &[])?, "eventConfigs", event_id)?;
        settlement.platform_percent = tok_u8(&config,"platformPercent")?;
        if settlement.platform_percent > 100 || settlement.creator_percent > 100 { return Err("Invalid payout fee".into()); }
        let pools = get("getOutcomePools", &[event_id_token(event_id),Token::new("outcomeIndex",TokenValue::Uint(AbiUint::new(settlement.winner as u128,8)))])?;
        settlement.private_winner_pool = tok_u128(&pools,"privatePool")?;
        settlement.public_winner_pool = tok_u128(&pools,"publicPool")?;
    } else if !settlement.private && settlement.refund_mode == 1 && settlement.total_pool > 0 {
        let reward = tok_u128(&get("getCreatorTimeoutReward", &event_input)?, "rewardPool")?;
        if reward > 0 && !creation_receipt::same_address(&tok_address(&event, "creator")?, wallet) {
            // Index 0 holds the creator's current stake. Older PM5 accounts return zero.
            let pools = get("getOutcomePools", &[
                event_id_token(event_id), Token::new("outcomeIndex", TokenValue::Uint(AbiUint::new(0, 8))),
            ])?;
            settlement.timeout_creator_stake = tok_u128(&pools, "publicPool")?;
            settlement.timeout_reward = reward;
        }
    }
    let user = make_addr_token("user",wallet)?;
    let count = tok_u64(&get("getUserEventBetCount", &[event_id_token(event_id),user.clone()])?,"value0")?;
    // Bound untrusted history and local VM work. Never return a silently truncated total.
    if count > 10_000 { return Err("Position history exceeds the current quote limit (10000 records)".into()); }
    let mut ids = std::collections::BTreeSet::new();
    for index in 0..count {
        let id = tok_u64(&get("getUserEventBetIdAt", &[event_id_token(event_id),user.clone(),
            Token::new("index",TokenValue::Uint(AbiUint::new(index as u128,32)))])?,"value0")?;
        if id == 0 { return Err("Invalid position history entry".into()); }
        ids.insert(id);
    }
    let mut total = 0u128;
    for id in ids {
        let position = get("getPosition", &[Token::new("betId",TokenValue::Uint(AbiUint::new(id as u128,64)))])?;
        if tok_u64(&position,"eventId")? != event_id
            || !creation_receipt::same_address(&tok_address(&position,"owner")?,wallet)
            || tok_bool(&position,"claimed")? { continue; }
        let amount = payout(&settlement,tok_u128(&position,"amount")?,tok_u8(&position,"outcome")?,tok_u8(&position,"poolKind")?)?;
        if amount > 0 {
            total = total.checked_add(amount).ok_or("Total payout exceeds uint128")?;
            quote.positions.push(ClaimPosition {bet_id:id,amount:amount.to_string()});
        }
    }
    quote.total_amount = total.to_string();
    Ok(quote)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn uint(name: &str, n: u128, bits: usize) -> Token { Token::new(name,TokenValue::Uint(AbiUint::new(n,bits))) }
    fn boolean(name: &str, b: bool) -> Token {Token::new(name,TokenValue::Bool(b))}
    fn state() -> Settlement { Settlement {status:5,private:false,refund_mode:0,pay_winners:true,refund_public:false,winner:1,
        private_pool:1000,public_pool:2000,total_pool:3000,platform_percent:2,creator_percent:3,
        private_winner_pool:500,public_winner_pool:1000,timeout_reward:0,timeout_creator_stake:0} }
    #[test]
    fn payout_matches_private_public_refund_freeze_and_rounding_rules() {
        let mut s=state();
        assert_eq!(payout(&s,100,1,1).unwrap(),196);
        assert_eq!(payout(&s,100,1,2).unwrap(),190);
        assert_eq!(payout(&s,100,2,2).unwrap(),0);
        s.refund_public=true;assert_eq!(payout(&s,100,2,2).unwrap(),100);
        s.pay_winners=false;assert_eq!(payout(&s,100,1,2).unwrap(),0);
        s.status=6;assert_eq!(payout(&s,100,2,2).unwrap(),100);
        s.refund_mode=1;s.timeout_reward=1000;assert_eq!(payout(&s,100,2,2).unwrap(),133);
        s.private=true;assert_eq!(payout(&s,100,2,1).unwrap(),100);
        s=state();s.public_pool=101;s.platform_percent=2;s.creator_percent=3;s.public_winner_pool=3;
        assert_eq!(payout(&s,1,1,2).unwrap(),32); // Fees are floored separately: (101-2-3)/3.
    }
    #[test]
    fn multiplication_is_widened_before_division_and_overflow_is_rejected() {
        assert_eq!(mul_div(u128::MAX,u128::MAX,u128::MAX).unwrap(),u128::MAX);
        assert_eq!(mul_div(9007199254740993,3,2).unwrap(),13510798882111489);
        assert!(mul_div(u128::MAX,2,1).is_err());assert!(mul_div(1,1,0).is_err());
        let mut s=state();s.status=6;s.refund_mode=1;s.total_pool=1;s.timeout_reward=1;
        assert!(payout(&s,u128::MAX,1,2).is_err());
        s=state();s.creator_percent=99;s.platform_percent=99;
        assert!(payout(&s,1,1,2).is_err());
    }
    fn mapped(name: &str, fields: Vec<Token>) -> Vec<Token> {
        vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
            [("73".into(),TokenValue::Tuple(fields))].into_iter().collect()))]
    }
    fn event_fields(status: u8) -> Vec<Token> {vec![uint("status",status as u128,8),boolean("isPrivate",false),uint("refundMode",0,8),
        boolean("payWinnersEnabled",true),boolean("refundPublicPool",false),uint("winner",1,8),uint("privatePool",1000,128),
        uint("publicPool",2000,128),uint("totalPool",3000,128),uint("creatorFeePercent",3,8)]}
    fn position(owner: &str, claimed: bool, amount: u128) -> Vec<Token> {vec![uint("eventId",73,64),make_addr_token("owner",owner).unwrap(),
        boolean("claimed",claimed),uint("amount",amount,128),uint("outcome",1,8),uint("poolKind",2,8)]}
    fn fixture(name: &str, input: &[Token], owner: &str, history: &[u64], positions: &HashMap<u64,Vec<Token>>) -> Result<Vec<Token>,String> {
        Ok(match name {
            "events"=>mapped("events",event_fields(5)),
            "eventConfigs"=>mapped("eventConfigs",vec![uint("platformPercent",2,8)]),
            "getEventToken"=>vec![uint("value0",3,32)],
            "getOutcomePools"=>vec![uint("privatePool",500,128),uint("publicPool",1000,128)],
            "getUserEventBetCount"=>{assert!(creation_receipt::same_address(&tok_address(input,"user")?,owner));vec![uint("value0",history.len() as u128,64)]},
            "getUserEventBetIdAt"=>vec![uint("value0",history[tok_u64(input,"index")? as usize] as u128,64)],
            "getPosition"=>positions.get(&tok_u64(input,"betId")?).ok_or("Missing position")?.clone(),
            _=>return Err(format!("Unexpected getter {name}")),
        })
    }
    #[test]
    fn snapshot_deduplicates_rebought_positions_and_excludes_sold_claimed_and_foreign_events() {
        let owner=format!("0:{}","1".repeat(64));
        let mut positions=[(1,position(&owner,false,100)),(2,position(PM_ADDRESS,false,100)),
            (3,position(&owner,true,100)),(4,position(&owner,false,100))].into_iter().collect::<HashMap<_,_>>();
        positions.get_mut(&4).unwrap()[0]=uint("eventId",74,64);
        let mut reads=vec![];
        let quote=quote_from_snapshot(73,&owner,|name,input|{
            if name=="getPosition"{reads.push(tok_u64(input,"betId")?);}
            fixture(name,input,&owner,&[1,2,1,3,4,1],&positions)
        }).unwrap();
        assert_eq!(reads,vec![1,2,3,4]);assert_eq!(quote.positions.len(),1);
        assert_eq!(quote.total_amount,"190");assert_eq!(quote.positions[0].bet_id,1);
        let sdk_wallet=format!("{}::{}",DAPP_ID,&owner[2..]);
        assert_eq!(quote_from_snapshot(73,&sdk_wallet,|n,i|fixture(n,i,&owner,&[1,1],&positions)).unwrap().total_amount,"190");
        let foreign=format!("{}::{}","f".repeat(64),&owner[2..]);
        assert!(quote_from_snapshot(73,&foreign,|_,_|panic!("must not read foreign dapp")).is_err());
    }
    #[test]
    fn sale_moves_claim_right_to_buyer_and_repurchase_moves_it_back_once() {
        let seller=format!("0:{}", "1".repeat(64));
        let buyer=format!("0:{}", "2".repeat(64));
        let mut positions=[(101,position(&buyer,false,100))].into_iter().collect::<HashMap<_,_>>();
        assert_eq!(quote_from_snapshot(73,&seller,|n,i|fixture(n,i,&seller,&[101],&positions)).unwrap().total_amount,"0");
        assert_eq!(quote_from_snapshot(73,&buyer,|n,i|fixture(n,i,&buyer,&[101],&positions)).unwrap().total_amount,"190");
        positions.insert(101,position(&seller,false,100));
        let rebought=quote_from_snapshot(73,&seller,|n,i|fixture(n,i,&seller,&[101,101],&positions)).unwrap();
        assert_eq!(rebought.positions.len(),1);
        assert_eq!(rebought.total_amount,"190");
        assert_eq!(quote_from_snapshot(73,&buyer,|n,i|fixture(n,i,&buyer,&[101],&positions)).unwrap().total_amount,"0");
        positions.insert(101,position(&seller,true,100));
        assert_eq!(quote_from_snapshot(73,&seller,|n,i|fixture(n,i,&seller,&[101,101],&positions)).unwrap().total_amount,"0");
    }
    #[test]
    fn more_than_batch_limit_can_be_collected_by_successive_individual_requests() {
        let owner=format!("0:{}","1".repeat(64));let history=(1..=25).collect::<Vec<_>>();
        let mut positions=history.iter().map(|id|(*id,position(&owner,false,10))).collect::<HashMap<_,_>>();
        let mut received=0;
        for remaining in (1..=25).rev() {
            let quote=quote_from_snapshot(73,&owner,|n,i|fixture(n,i,&owner,&history,&positions)).unwrap();
            assert_eq!(quote.positions.len(),remaining);assert_eq!(quote.total_amount,(remaining*19).to_string());
            let selected=&quote.positions[0];received+=selected.amount.parse::<u128>().unwrap();
            positions.get_mut(&selected.bet_id).unwrap()[2]=boolean("claimed",true);
        }
        let empty=quote_from_snapshot(73,&owner,|n,i|fixture(n,i,&owner,&history,&positions)).unwrap();
        assert!(empty.positions.is_empty());assert_eq!(empty.total_amount,"0");assert_eq!(received,475);
    }
    #[test]
    fn missing_data_unknown_currency_and_incomplete_history_never_produce_partial_quote() {
        let owner=format!("0:{}","1".repeat(64));let positions=[(1,position(&owner,false,100))].into_iter().collect();
        for fail in ["events","eventConfigs","getEventToken","getOutcomePools","getUserEventBetCount","getUserEventBetIdAt","getPosition"] {
            assert!(quote_from_snapshot(73,&owner,|n,i|if n==fail {Err("network/data failure".into())}else{fixture(n,i,&owner,&[1],&positions)}).is_err());
        }
        assert!(quote_from_snapshot(73,&owner,|n,i|if n=="getEventToken"{Ok(vec![uint("value0",4,32)])}else{fixture(n,i,&owner,&[1],&positions)}).is_err());
        assert!(quote_from_snapshot(73,&owner,|n,i|if n=="getUserEventBetCount"{Ok(vec![uint("value0",10001,64)])}else{fixture(n,i,&owner,&[1],&positions)}).is_err());
    }
    #[test]
    fn timeout_refund_requires_reward_data_and_total_sum_does_not_wrap() {
        let owner=format!("0:{}","1".repeat(64));let positions=[(1,position(&owner,false,u128::MAX)),(2,position(&owner,false,1))].into_iter().collect();
        let cancelled=||{let mut fields=event_fields(6);fields[2]=uint("refundMode",1,8);mapped("events",fields)};
        assert!(quote_from_snapshot(73,&owner,|n,i|if n=="events"{Ok(cancelled())}else{fixture(n,i,&owner,&[1],&positions)}).is_err());
        assert!(quote_from_snapshot(73,&owner,|n,i|match n {
            "events"=>Ok(cancelled()),"getCreatorTimeoutReward"=>Ok(vec![uint("rewardPool",0,128)]),
            _=>fixture(n,i,&owner,&[1,2],&positions),
        }).is_err());
    }
    #[ignore = "read-only mainnet snapshot check; run explicitly"]
    #[tokio::test]
    async fn live_claim_snapshot_reads_deployed_getters_without_transactions() {
        let account=fetch_account_boc_mode(PM_ADDRESS,false).await.unwrap();
        let get=|name: &str,input: &[Token]|run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input);
        let data=get("events",&[]).unwrap();
        let TokenValue::Map(_,_,events)=&data.iter().find(|t|t.name=="events").unwrap().value else {panic!("events map");};
        let mut candidates=events.iter().filter_map(|(id,value)| {
            let TokenValue::Tuple(fields)=value else {return None;};
            [5,6].contains(&tok_u8(fields,"status").ok()?).then(||id.parse::<u64>().unwrap())
        }).collect::<Vec<_>>();candidates.sort_unstable();candidates.reverse();
        for event_id in candidates.into_iter().take(20) {
            let count=tok_u64(&get("getEventBetCount",&[event_id_token(event_id)]).unwrap(),"value0").unwrap();
            if count==0 {continue;}
            let bet_id=tok_u64(&get("getEventBetIdAt",&[event_id_token(event_id),uint("index",0,32)]).unwrap(),"value0").unwrap();
            let pos=get("getPosition",&[uint("betId",bet_id as u128,64)]).unwrap();
            let owner=tok_address(&pos,"owner").unwrap();
            let settlement=super::settlement::from_snapshot(event_id,get).unwrap();
            println!("Read-only deployed settlement: event {}, processed {}/{}, frozen {}, can_continue {}",event_id,settlement.next_index,settlement.total,settlement.frozen,settlement.can_continue);
            let quote=quote_from_snapshot(event_id,&owner,get).unwrap();
            println!("Read-only deployed quote: event {}, {} payable positions",event_id,quote.positions.len());
            return;
        }
        panic!("No settled event with positions to exercise deployed getters");
    }

}
