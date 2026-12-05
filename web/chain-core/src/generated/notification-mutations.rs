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
