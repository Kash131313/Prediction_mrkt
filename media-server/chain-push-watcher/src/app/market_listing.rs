//! Seller actions from one fresh PM account snapshot. Prices never use floating point.
use super::*;

#[derive(Clone,Debug,Serialize,Deserialize,PartialEq)]
#[serde(deny_unknown_fields)]
pub struct ListingQuote {
    pub event_id:u64, pub bet_id:u64, pub action:ListingAction, pub bet_token:u32,
    pub current_price:String, pub fee:String, pub fee_recipient:String, pub sale_percent:u8,
}

pub(super) fn from_snapshot(event_id:u64,bet_id:u64,action:ListingAction,wallet:&str,now:u64,
    mut get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>,
)->Result<ListingQuote,String> {
    if event_id==0 || bet_id==0 {return Err("Недопустимая позиция.".into());}
    let input=[Token::new("betId",TokenValue::Uint(AbiUint::new(bet_id as u128,64)))];
    let position=get("getPosition",&input)?;
    if tok_u64(&position,"eventId")?!=event_id || !creation_receipt::same_address(wallet,&tok_address(&position,"owner")?)
        || tok_bool(&position,"claimed")? || tok_u8(&position,"poolKind")?!=2 {
        return Err("Продавать можно только свою неоплаченную позицию публичного пула.".into());
    }
    let listed=tok_bool(&position,"listed")?;
    if listed!=(action!=ListingAction::Create) {return Err("Предложение изменилось. Обновите список позиций.".into());}
    let event=claims::map_fields(&get("events",&[])?,"events",event_id)?;
    if action!=ListingAction::Cancel {
        let deadline=tok_u32(&event,"deadline")?;
        if tok_u8(&event,"status")?!=1 || deadline==0 || now>=u64::from(deadline) {
            return Err("Создание и изменение цены доступны только до срока открытого события.".into());
        }
    }
    let current_price=if action==ListingAction::Create {"0".into()} else {
        let listing=get("getListing",&input)?;
        let price=tok_u128(&listing,"price")?;
        if tok_u64(&listing,"eventId")?!=event_id || !tok_bool(&listing,"active")?
            || !creation_receipt::same_address(wallet,&tok_address(&listing,"seller")?)
            || price==0 || tok_u128(&position,"askPrice")?!=price {
            return Err("Цена, продавец или состояние предложения изменились.".into());
        }
        price.to_string()
    };
    let bet_token=tok_u32(&get("getEventToken",&[event_id_token(event_id)])?,"value0")?;
    token_id_str(bet_token)?;
    let mut quote=ListingQuote{event_id,bet_id,action,bet_token,current_price,fee:"0".into(),fee_recipient:String::new(),sale_percent:0};
    if action!=ListingAction::Cancel {
        let config=claims::map_fields(&get("eventConfigs",&[])?,"eventConfigs",event_id)?;
        quote.sale_percent=tok_u8(&config,"secondarySalePercent")?;
        if quote.sale_percent>100 {return Err("Неизвестная комиссия продажи.".into());}
        if action==ListingAction::Create {
            let fee=tok_u128(&config,"secondaryListingFee")?;
            quote.fee=fee.to_string();
            if fee>0 {
                let address=tok_address(&get("revenueAddress",&[])?,"revenueAddress")?;
                let canonical=crate::blockchain::to_legacy_address(&address);
                if !creation_receipt::same_address(&address,&canonical) || canonical==format!("0:{}","0".repeat(64)) {
                    return Err("Не удалось проверить получателя сбора.".into());
                }
                quote.fee_recipient=canonical;
            }
        }
    }
    Ok(quote)
}

#[cfg(test)]
mod tests {
    use super::*;
    const OWNER:&str="0:1111111111111111111111111111111111111111111111111111111111111111";
    const REVENUE:&str="0:2222222222222222222222222222222222222222222222222222222222222222";
    fn uint(name:&str,n:u128,bits:usize)->Token {Token::new(name,TokenValue::Uint(AbiUint::new(n,bits)))}
    fn boolean(name:&str,b:bool)->Token {Token::new(name,TokenValue::Bool(b))}
    fn fixture(action:ListingAction)->std::collections::HashMap<&'static str,Vec<Token>> {
        [("getPosition",vec![uint("eventId",73,64),make_addr_token("owner",OWNER).unwrap(),uint("poolKind",2,8),
            boolean("claimed",false),boolean("listed",action!=ListingAction::Create),uint("askPrice",9_007_199_254_740_993,128)]),
         ("getListing",vec![uint("eventId",73,64),make_addr_token("seller",OWNER).unwrap(),boolean("active",true),uint("price",9_007_199_254_740_993,128)]),
         ("events",vec![uint("status",1,8),uint("deadline",200,32)]),
         ("eventConfigs",vec![uint("secondaryListingFee",u128::MAX,128),uint("secondarySalePercent",2,8)]),
         ("getEventToken",vec![uint("value0",3,32)]),
         ("revenueAddress",vec![make_addr_token("revenueAddress",REVENUE).unwrap()])].into_iter().collect()
    }
    fn run(data:&std::collections::HashMap<&str,Vec<Token>>,action:ListingAction,wallet:&str,now:u64)->Result<ListingQuote,String> {
        from_snapshot(73,321,action,wallet,now,|name,_|{
            let values=data.get(name).ok_or("missing getter")?.clone();
            Ok(if ["events","eventConfigs"].contains(&name) {
                vec![Token::new(name,TokenValue::Map(tvm_abi::ParamType::Uint(64),tvm_abi::ParamType::Tuple(vec![]),
                    [("73".into(),TokenValue::Tuple(values))].into_iter().collect()))]
            } else {values})
        })
    }
    fn set(data:&mut std::collections::HashMap<&str,Vec<Token>>,getter:&str,t:Token) {let v=data.get_mut(getter).unwrap();v.retain(|old|old.name!=t.name);v.push(t);}
    #[test]
    fn seller_quote_preserves_exact_price_fee_and_currency_and_cancel_ignores_deadlines() {
        for action in [ListingAction::Create,ListingAction::Edit,ListingAction::Cancel] {for token in [1,2,3] {
            let mut data=fixture(action);set(&mut data,"getEventToken",uint("value0",token,32));
            let q=run(&data,action,OWNER,199).unwrap();assert_eq!(q.bet_token,token as u32);
            assert_eq!(q.fee,if action==ListingAction::Create {u128::MAX.to_string()}else{"0".into()});
            assert_eq!(q.current_price,if action==ListingAction::Create {"0"}else{"9007199254740993"});
            assert_eq!(run(&data,action,OWNER,200).is_ok(),action==ListingAction::Cancel);
        }}
        for status in [2,3,4,5,6,7] {let mut d=fixture(ListingAction::Cancel);set(&mut d,"events",uint("status",status,8));assert!(run(&d,ListingAction::Cancel,OWNER,300).is_ok());}
    }
    #[test]
    fn seller_quote_rejects_changed_owner_private_position_paid_or_stale_listing() {
        for action in [ListingAction::Create,ListingAction::Edit,ListingAction::Cancel] {
            let base=fixture(action);
            for (getter,t) in [("getPosition",make_addr_token("owner",REVENUE).unwrap()),("getPosition",boolean("claimed",true)),
                ("getPosition",uint("poolKind",1,8)),("getPosition",uint("eventId",74,64)),("getPosition",boolean("listed",action==ListingAction::Create))] {
                let mut data=base.clone();set(&mut data,getter,t);assert!(run(&data,action,OWNER,100).is_err());
            }
            if action!=ListingAction::Create {
                for t in [make_addr_token("seller",REVENUE).unwrap(),boolean("active",false),uint("eventId",74,64),uint("price",42,128)] {
                    let mut d=base.clone();set(&mut d,"getListing",t);assert!(run(&d,action,OWNER,100).is_err());
                }
            }
            assert!(run(&base,action,&format!("{}::{}",DAPP_ID,&OWNER[2..]),100).is_ok());
            assert!(run(&base,action,&format!("{}::{}","f".repeat(64),&OWNER[2..]),100).is_err());
        }
    }
    #[test]
    fn seller_quote_fails_closed_on_missing_fee_currency_deadline_or_revenue_but_accepts_zero_fee() {
        let action=ListingAction::Create;let base=fixture(action);
        for getter in ["getPosition","events","eventConfigs","getEventToken","revenueAddress"] {
            let mut data=base.clone();data.remove(getter);assert!(run(&data,action,OWNER,100).is_err());
        }
        for (getter,t) in [("events",uint("status",7,8)),("events",uint("deadline",0,32)),("getEventToken",uint("value0",4,32)),
            ("eventConfigs",uint("secondarySalePercent",101,8))] {
            let mut d=base.clone();set(&mut d,getter,t);assert!(run(&d,action,OWNER,100).is_err());
        }
        let mut d=base;set(&mut d,"eventConfigs",uint("secondaryListingFee",0,128));d.remove("revenueAddress");
        let q=run(&d,action,OWNER,100).unwrap();assert_eq!(q.fee,"0");assert!(q.fee_recipient.is_empty());
        assert!(from_snapshot(0,321,action,OWNER,100,|_,_|panic!("invalid id")).is_err());
    }
}
