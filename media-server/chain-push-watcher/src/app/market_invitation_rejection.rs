//! rejectInvitation does not sync deadlines or send the creator's refund.
use super::*;
#[derive(Debug,Serialize)]
pub struct InvitationRejectionQuote {pub event_id:u64,pub bet_token:u32}

pub(super) fn from_snapshot(event_id:u64,wallet:&str,
    mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>,
)->Result<InvitationRejectionQuote,String> {
    if event_id==0 {return Err("Недопустимое приглашение.".into());}
    let event=claims::map_fields(&get("events",&[])?,"events",event_id)?;
    if !tok_bool(&event,"isPrivate")? || tok_bool(&event,"inviteAccepted")? || tok_u8(&event,"status")?!=2
        || !creation_receipt::same_address(wallet,&tok_address(&event,"opponent")?) {
        return Err("Отклонить может только приглашённый, пока пари ещё ожидает ответа.".into());
    }
    let token=tok_u32(&get("getEventToken",&[event_id_token(event_id)])?,"value0")?;
    token_id_str(token)?;
    Ok(InvitationRejectionQuote{event_id,bet_token:token})
}

#[cfg(test)]
mod tests {
    use super::*;
    const WALLET:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    fn uint(name:&str,n:u128,bits:usize)->Token {Token::new(name,TokenValue::Uint(AbiUint::new(n,bits)))}
    fn fields()->Vec<Token> {vec![Token::new("isPrivate",TokenValue::Bool(true)),Token::new("inviteAccepted",TokenValue::Bool(false)),
        uint("status",2,8),make_addr_token("opponent",WALLET).unwrap()]}
    fn run(wallet:&str,data:Vec<Token>,currency:u128)->Result<InvitationRejectionQuote,String> {
        from_snapshot(73,wallet,|name,_|Ok(match name {
            "events"=>vec![Token::new("events",TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                [("73".into(),TokenValue::Tuple(data.clone()))].into_iter().collect()))],
            "getEventToken"=>vec![uint("value0",currency,32)],_=>panic!("unexpected getter"),
        }))
    }
    #[test]
    fn only_the_invited_wallet_can_decline_a_waiting_private_bet_without_a_time_limit() {
        // No timing fields are required: rejectInvitation does not check time or run _syncEvent.
        for currency in [1,2,3] {let q=run(WALLET,fields(),currency).unwrap();assert_eq!(q.event_id,73);assert_eq!(q.bet_token,currency as u32);}
        let sdk3=format!("{}::{}",DAPP_ID,&WALLET[2..]);assert!(run(&sdk3,fields(),3).is_ok());
        let foreign=format!("{}::{}","f".repeat(64),&WALLET[2..]);assert!(run(&foreign,fields(),3).is_err());
        assert!(run(PM_ADDRESS,fields(),3).is_err());
        for replacement in [Token::new("isPrivate",TokenValue::Bool(false)),Token::new("inviteAccepted",TokenValue::Bool(true)),
            uint("status",1,8),uint("status",3,8),uint("status",4,8),uint("status",5,8),uint("status",6,8),uint("status",7,8)] {
            let mut data=fields();data.retain(|t|t.name!=replacement.name);data.push(replacement);assert!(run(WALLET,data,3).is_err());
        }
    }
    #[test]
    fn unknown_invitation_fields_or_currency_never_grant_permission() {
        for missing in ["isPrivate","inviteAccepted","status","opponent"] {
            let mut data=fields();data.retain(|t|t.name!=missing);assert!(run(WALLET,data,3).is_err());
        }
        for currency in [0,4] {assert!(run(WALLET,fields(),currency).is_err());}
        assert!(from_snapshot(73,WALLET,|_,_|Err("offline".into())).is_err());
        assert!(from_snapshot(0,WALLET,|_,_|panic!("invalid ID must not read")).is_err());
    }
}
