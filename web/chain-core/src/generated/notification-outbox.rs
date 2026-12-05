#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry{card:Option<Value>,read:bool,deleted:bool}
#[derive(Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Outbox{version:u8,wallet:String,entries:BTreeMap<String,Entry>}
fn revision(id:&str,e:&Entry)->String{hash(&serde_json::to_vec(&json!({"id":id,"value":e})).unwrap_or_default())}
pub(super) fn queue(state:&mut Outbox,cards:&[Value],ids:&[Value],action:&str)->Result<(),String>{
 if cards.is_empty()&&ids.is_empty(){return Ok(());}let mut out=state.clone();
 for card in cards{validate_card(card)?;let id=card["id"].as_str().ok_or("FEED_CARD")?.to_owned();let old=out.entries.entry(id).or_insert(Entry{card:None,read:false,deleted:false});old.read|=card["read"]==true;old.card=Some(card.clone());}
 for id in ids{let id=id.as_str().ok_or("FEED_CARD")?.to_owned();let old=out.entries.entry(id).or_insert(Entry{card:None,read:false,deleted:false});old.read|=action=="read";old.deleted|=action=="delete";}
 if out.entries.len()>100000{return Err("FEED_ARCHIVE_LIMIT".into());}{*state=out;Ok(())}
}
pub(super) fn pending(out:&Outbox)->Result<Value,String>{Ok(json!({"entries":out.entries.iter().take(100).map(|(id,e)|json!({"id":id,"revision":revision(id,e),"card":e.card,"read":e.read,"deleted":e.deleted})).collect::<Vec<_>>(),"hasMore":out.entries.len()>100}))}
pub(super) fn ack(state:&mut Outbox,args:&Value)->Result<Value,String>{let entries=args["entries"].as_array().filter(|a|a.len()<=100).ok_or("FEED_CARD")?;let mut out=state.clone();for e in entries{let id=e["id"].as_str().ok_or("FEED_CARD")?;if out.entries.get(id).is_some_and(|old|Some(revision(id,old).as_str())==e["revision"].as_str()){out.entries.remove(id);}}*state=out;Ok(json!({"ok":true}))}
