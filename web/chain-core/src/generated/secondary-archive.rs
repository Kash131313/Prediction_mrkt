pub fn archived(wallet:&str,data:Value,until:Option<u32>)->Result<Page,String>{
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
 let before=data["before"].as_str().map(|c|format!("archive:{c}"));
 let until=until.unwrap_or(limit.max(1));Ok(Page{wallet,trades,before,until,history_complete:false,source:"archive".into()})
}
