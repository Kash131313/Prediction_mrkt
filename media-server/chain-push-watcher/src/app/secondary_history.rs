//! Read-only, paged secondary trades from finalized PM transaction BOCs.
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
pub async fn get(wallet:&str,before:Option<String>,until:Option<u32>)->Result<Page,String>{
    let wallet=blockchain::wallet_transfer::wallet_address(wallet)?;
    if before.as_deref().is_some_and(|c|!cursor(c))||before.is_some()!=until.is_some(){return Err(READ.into());}
    let mut result=None;
    for endpoint in [blockchain::MAINNET_URL,blockchain::MAINNET_FALLBACK_URL]{
        let attempt=async {
            let final_time=blockchain::chain_cursor::get_finalized_timestamp_at(endpoint).await?;
            let end=until.unwrap_or(final_time);
            if end==0||end>final_time{return Err(READ.to_owned());}
            let bound=before.clone().unwrap_or_else(||blockchain::chain_cursor::finalized_before(end));
            let q=format!(r#"{{ blockchain {{ account(account_id:"{}", dapp_id:"{}") {{ transactions(last:{LIMIT},archive:true,before:{},allow_latest_inconsistent_data:false) {{ edges {{ cursor node {{ id account_addr boc status_name }} }} pageInfo {{ hasPreviousPage }} }} }} }} }}"#,blockchain::extract_account_id(PM_ADDRESS),blockchain::DAPP_ID,serde_json::to_string(&bound).map_err(|_|READ)?);
            let response=blockchain::graphql_query(endpoint,&q).await?;
            let (trades,next)=rows(&response,&wallet,Some(&bound),end)?;
            Ok::<_,String>((trades,next,end))
        };
        if let Ok(Ok(value))=tokio::time::timeout(std::time::Duration::from_secs(10),attempt).await {result=Some(value);break;}
    }
    let (mut trades,before,until)=result.ok_or(READ)?;
    trades=enrich(trades).await?;
    Ok(Page{wallet,trades,before,until,history_complete:false,source:"network".into()})
}

async fn enrich(mut trades:Vec<Trade>)->Result<Vec<Trade>,String>{
    if !trades.is_empty(){
        let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
        trades=tokio::task::spawn_blocking(move||{
            for trade in &mut trades {
                if !trade.metadata_missing{continue;}
                let position=trade_read::history_position(trade.bet_id,|name,input|run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input))?;
                if position.event_id!=trade.event_id{return Err(READ.to_owned());}
                trade.event_title=position.event_title;trade.outcome_label=position.outcome_label;
                trade.amount_nano=position.amount_nano;trade.bet_token=position.bet_token;trade.metadata_missing=false;
            }
            Ok::<_,String>(trades)
        }).await.map_err(|_|READ)??;
    }
    Ok(trades)
}

pub async fn archived(wallet:&str,data:Value,until:Option<u32>)->Result<Page,String>{
 let wallet=blockchain::wallet_transfer::wallet_address(wallet)?;
 if data["wallet"].as_str().is_none_or(|s|!creation_receipt::same_address(s,&wallet)){return Err(READ.into());}
 let records=data["records"].as_array().ok_or(READ)?;if records.len()>100{return Err(READ.into());}
 let mut trades=Vec::new();
 let mut limit=until.unwrap_or(0);
 for r in records{
  if r["category"]!="secondary"||r["kind"]!="ListingBought"{return Err(READ.into());}
  let d=&r["payload"];let seller=notification_facts::address(d,"seller")?;let buyer=notification_facts::address(d,"buyer")?;
  let side=if creation_receipt::same_address(&buyer,&wallet){"buy"}else if creation_receipt::same_address(&seller,&wallet){"sell"}else{return Err(READ.into())};
  let price=d["price"].as_str().ok_or(READ)?;let price=if let Some(s)=price.strip_prefix("0x"){u128::from_str_radix(s,16)}else{price.parse::<u128>()}.map_err(|_|READ)?;if price==0{return Err(READ.into());}
  let id=r["id"].as_str().ok_or(READ)?.to_string();let transaction_id=r["transaction_id"].as_str().ok_or(READ)?.to_string();
  if !blockchain::wallet_transfer::hash(&id)||!blockchain::wallet_transfer::hash(&transaction_id){return Err(READ.into());}
  let created_at=u32::try_from(r["created"].as_u64().ok_or(READ)?).map_err(|_|READ)?;limit=limit.max(created_at.saturating_add(1));
  trades.push(Trade{id,transaction_id,event_id:notification_facts::number(d,"eventId")?,bet_id:notification_facts::number(d,"betId")?,side:side.into(),seller,buyer,price_nano:price.to_string(),created_at,event_title:String::new(),outcome_label:String::new(),amount_nano:String::new(),bet_token:0,metadata_missing:true});
 }
 for (trade,record) in trades.iter_mut().zip(records){
  let m=&record["metadata"];
  trade.bet_token=m["bet_token"].as_u64().or_else(||record["payload"]["bet_token"].as_u64()).and_then(|n|u32::try_from(n).ok()).filter(|n|(1..=3).contains(n)).unwrap_or(0);
  if let (Some(title),Some(outcome),Some(amount))=(m["event_title"].as_str(),m["outcome_label"].as_str(),m["amount_nano"].as_str()){
   if trade.bet_token>0&&amount.parse::<u128>().is_ok_and(|n|n>0){trade.event_title=title.into();trade.outcome_label=outcome.into();trade.amount_nano=amount.into();trade.metadata_missing=false;}
  }
 }
 let trades=if trades.iter().any(|t|t.metadata_missing){
  match tokio::time::timeout(std::time::Duration::from_secs(8),enrich(trades.clone())).await{Ok(Ok(enriched))=>enriched,_=>trades}
 }else{trades};
 let before=data["before"].as_str().map(|c|format!("archive:{c}"));
 let until=until.unwrap_or(limit.max(1));Ok(Page{wallet,trades,before,until,history_complete:false,source:"archive".into()})
}
