use super::*;
use serde_json::Value;
use crate::blockchain;
use std::collections::HashSet;
use tvm_block::Transaction;
const READ: &str = "SECONDARY_HISTORY_READ";
const LIMIT: usize = 80;
#[derive(Debug, Clone, Serialize)]
pub struct Trade {
    pub id: String, pub transaction_id: String, pub event_id: u64, pub bet_id: u64,
    pub side: String, pub seller: String, pub buyer: String, pub price_nano: String,
    pub created_at: u32, pub event_title: String, pub outcome_label: String,
    pub amount_nano: String, pub bet_token: u32, pub metadata_missing:bool,
}
#[derive(Debug, Serialize)]
pub struct Page {pub wallet:String, pub trades:Vec<Trade>, pub before:Option<String>, pub until:u32, pub history_complete:bool,pub source:String}
fn cursor(s:&str)->bool { !s.is_empty() && s.len()<=512 && !s.chars().any(char::is_control) }
pub(super) fn rows(response:&Value,wallet:&str,before:Option<&str>,until:u32)->Result<(Vec<Trade>,Option<String>),String>{
    if response.get("errors").is_some_and(|v|v.as_array().is_none_or(|a|!a.is_empty())) {return Err(READ.into());}
    let conn=response.pointer("/data/blockchain/account/transactions").ok_or(READ)?;
    let edges=conn["edges"].as_array().ok_or(READ)?;
    conn["pageInfo"]["hasPreviousPage"].as_bool().ok_or(READ)?;
    if edges.len()>LIMIT{return Err(READ.into());}
    let mut seen=HashSet::new();let mut ids=HashSet::new();let mut trades=Vec::new();let mut next=None;let mut previous=None;
    for edge in edges {
        let c=edge["cursor"].as_str().filter(|c|cursor(c)&&Some(*c)!=before).ok_or(READ)?;
        if !seen.insert(c)||before.is_some_and(|b|c>=b)||previous.as_ref().is_some_and(|n:&String|c<=n.as_str()){return Err(READ.into());}
        if next.is_none(){next=Some(c.to_owned());}previous=Some(c.to_owned());
        let node=&edge["node"];
        let facts=notification_facts::decode(node)?;
        let bytes=blockchain::b64_decode(node["boc"].as_str().ok_or(READ)?)?;
        let cell=read_single_root_boc(&bytes).map_err(|_|READ)?;
        let tx=Transaction::construct_from_cell(cell).map_err(|_|READ)?;
        if tx.now()>=until {return Err(READ.into());}
        if !facts.is_empty(){
            let tvm_block::TransactionDescr::Ordinary(d)=tx.read_description().map_err(|_|READ)? else{return Err(READ.into());};
            if d.action.as_ref().is_none_or(|a|!a.valid||!a.success||a.no_funds||a.result_code!=0||a.skipped_actions!=0){return Err(READ.into());}
        }
        for f in facts.into_iter().filter(|f|f.kind=="ListingBought") {
            if !ids.insert(f.message_id.clone()){return Err(READ.into());}
            let seller=notification_facts::address(&f.data,"seller")?;
            let buyer=notification_facts::address(&f.data,"buyer")?;
            let side=if creation_receipt::same_address(&buyer,wallet){"buy"}else if creation_receipt::same_address(&seller,wallet){"sell"}else{continue};
            if creation_receipt::same_address(&seller,&buyer){return Err(READ.into());}
            let bet_id=notification_facts::number(&f.data,"betId")?;if bet_id==0{return Err(READ.into());}
            let price=f.data["price"].as_str().ok_or(READ)?;
            let price=if let Some(s)=price.strip_prefix("0x"){u128::from_str_radix(s,16)}else{price.parse::<u128>()}.map_err(|_|READ)?;
            if price==0{return Err(READ.into());}
            trades.push(Trade{id:f.message_id,transaction_id:f.transaction_id,event_id:f.event_id,bet_id,side:side.into(),seller,buyer,price_nano:price.to_string(),created_at:tx.now(),event_title:String::new(),outcome_label:String::new(),amount_nano:String::new(),bet_token:0,metadata_missing:true});
        }
    }
    // Nonempty pages always get a continuation probe: the live pageInfo hint
    // is not sufficient to prove exhaustion. A repeated cursor fails closed.
    trades.reverse();Ok((trades,next))
}
