fn apply(mut j:Journal,action:&str,args:&Value)->Result<(Journal,Vec<Value>),String>{let wallet=j.wallet.clone();let mut added=vec![];match action{
"feed-initialize"=>{j.migrated=true;j.legacy_problem=false;},"feed-load"|"feed-restore"=>{},
        "feed-append" | "feed-migrate" => {
            if action != "feed-migrate" || !j.migrated {
                let cards = args["cards"].as_array().ok_or("FEED_CARD")?;
                if cards.len() > 500 {
                    return Err("FEED_CARD".into());
                }
                for card in cards {
                    if merge(&mut j, card.clone())? {
                        added.push(card["id"].clone());
                    }
                }
                if action == "feed-migrate" {
                    j.migrated = true;
                }

            }
        }
        "feed-read" | "feed-delete" => {
            let ids = args["ids"].as_array().ok_or("FEED_CARD")?;
            if ids.len() > 500 {
                return Err("FEED_CARD".into());
            }
            if action == "feed-delete" {
                for id in ids {let key=hash(id.as_str().ok_or("FEED_CARD")?.as_bytes());if !j.deleted.contains(&key){j.deleted.push(key);}}
                // Never evict deletion records silently: an old server replay
                // must not resurrect a card removed by its owner.
                if j.deleted.len() > 16384 {
                    return Err("FEED_DELETE_LIMIT".into());
                }
                j.cards.retain(|v| !ids.contains(&v["id"]));
            } else {
                for card in &mut j.cards {
                    if ids.contains(&card["id"]) {
                        card["read"] = json!(true);
                    }
                }
            }

        }
        "feed-page" => {
            let p = &args["page"];
            let after = args["after"].as_u64().ok_or("FEED_RESPONSE")?;
            let expected = args["stream"].as_str().ok_or("FEED_RESPONSE")?;
            if after != j.cursor || expected != j.stream {
                return Err("FEED_CURSOR".into());
            }
            let cursor = p["cursor"].as_u64().ok_or("FEED_RESPONSE")?;
            let head = p["head"].as_u64().ok_or("FEED_RESPONSE")?;
            let floor = p["floor"].as_u64().ok_or("FEED_RESPONSE")?;
            let stream = p["streamId"].as_str().ok_or("FEED_RESPONSE")?;
            let reset = p["reset"].as_bool().ok_or("FEED_RESPONSE")?;
            let gap = p["gap"].as_bool().ok_or("FEED_RESPONSE")?;
            let events = p["events"].as_array().ok_or("FEED_RESPONSE")?;
            if p["version"] != 1
                || p["walletAddress"] != wallet
                || stream.len() != 64
                || !stream.bytes().all(|b| b.is_ascii_hexdigit())
                || !p["hasMore"].is_boolean()
                || floor > cursor
                || cursor > head
                || head > 9007199254740991
                || events.len() > 100
                || reset != ((!j.stream.is_empty() && j.stream != stream) || after > head)
                || gap != ((if reset { 0 } else { after }) < floor)
                || !reset && !j.stream.is_empty() && j.stream != stream
            {
                return Err("FEED_RESPONSE".into());
            }
            let mut seq = if reset { floor } else { after.max(floor) };
            let mut page_ids = std::collections::HashSet::new();
            for event in events {
                if !page_ids.insert(
                    event["data"]["notificationId"]
                        .as_str()
                        .ok_or("FEED_RESPONSE")?,
                ) {
                    return Err("FEED_RESPONSE".into());
                }
                let next = event["seq"].as_u64().ok_or("FEED_RESPONSE")?;
                if next <= seq || next > cursor {
                    return Err("FEED_RESPONSE".into());
                }
                seq = next;
            }
            if seq != cursor || p["hasMore"] == true && (events.is_empty() || cursor >= head) {
                return Err("FEED_RESPONSE".into());
            }
            let cards = args["cards"].as_array().ok_or("FEED_RESPONSE")?;
            if cards.len() != events.len() {
                return Err("FEED_RESPONSE".into());
            }
            for (card, event) in cards.iter().zip(events) {
                if card["id"] != event["data"]["notificationId"] {
                    return Err("FEED_RESPONSE".into());
                }
                if merge(&mut j, card.clone())? {
                    added.push(card["id"].clone());
                }
            }
            j.cursor = cursor;
            j.stream = stream.into();
            j.gap |= gap || reset;

        }
_=>return Err("FEED_ACTION".into())}Ok((j,added))}
