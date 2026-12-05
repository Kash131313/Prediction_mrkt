#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    version: u8,
    wallet: String,
    cards: Vec<Value>,
    seen: Vec<String>,
    deleted: Vec<String>,
    stream: String,
    cursor: u64,
    gap: bool,
    migrated: bool,
    legacy_problem: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    checksum: String,
    journal: Journal,
}
fn hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}
fn empty(wallet: &str) -> Journal {
    Journal {
        version: 1,
        wallet: wallet.into(),
        cards: vec![],
        seen: vec![],
        deleted: vec![],
        stream: String::new(),
        cursor: 0,
        gap: false,
        migrated: false,
        legacy_problem: false,
    }
}
fn decode(bytes: &[u8], wallet: &str) -> Result<Journal, String> {
    let e: Envelope = serde_json::from_slice(bytes).map_err(|_| "FEED_STORAGE")?;
    let j = e.journal;
    if j.version != 1
        || j.wallet != wallet
        || j.cards.len() > 500
        || j.seen.len() > 4096
        || j.deleted.len() > 16384
        || j.deleted
            .iter()
            .any(|id| id.len() != 64 || !id.bytes().all(|b| b.is_ascii_hexdigit()))
        || e.checksum != hash(&serde_json::to_vec(&j).map_err(|_| "FEED_STORAGE")?)
    {
        return Err("FEED_STORAGE".into());
    }
    let mut ids = std::collections::HashSet::new();
    for card in &j.cards {
        validate_card(card).map_err(|_| "FEED_STORAGE")?;
        if !ids.insert(card["id"].as_str().unwrap()) {
            return Err("FEED_STORAGE".into());
        }
    }
    if j.cursor > 9007199254740991
        || !j.stream.is_empty()
            && (j.stream.len() != 64 || !j.stream.bytes().all(|b| b.is_ascii_hexdigit()))
        || j.seen.iter().any(|id| {
            id.is_empty()
                || id.len() > 256
                || !id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b":_.-".contains(&b))
        })
    {
        return Err("FEED_STORAGE".into());
    }
    Ok(j)
}
fn validate_card(v: &Value) -> Result<(), String> {
    let id = v["id"].as_str().ok_or("FEED_CARD")?;
    if id.is_empty()
        || id.len() > 256
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":_.-".contains(&b))
        || !v.is_object()
        || serde_json::to_vec(v).map_err(|_| "FEED_CARD")?.len() > 8192
        || !v["title"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 1024)
        || !v["body"].as_str().is_some_and(|s| s.len() <= 4096)
        || !v["timestamp"]
            .as_u64()
            .is_some_and(|n| n > 0 && n <= 9007199254740991)
        || !matches!(
            v["targetScreen"].as_str().unwrap_or(""),
            "" | "wallet-history"
                | "market-event"
                | "secondary-market"
                | "market-main"
                | "market"
                | "main"
                | "settings"
                | "admin-market"
                | "messenger"
                | "messenger-main"
                | "messenger-groups"
                | "messenger-chat"
                | "messenger-group-chat"
        )
    {
        return Err("FEED_CARD".into());
    }
    let fields = [
        "id",
        "type",
        "title",
        "body",
        "timestamp",
        "targetScreen",
        "params",
        "read",
        "legacy",
        "market_proof_version",
        "localized",
        "preferenceKey",
    ];
    if v.as_object()
        .unwrap()
        .keys()
        .any(|k| !fields.contains(&k.as_str()))
    {
        return Err("FEED_CARD".into());
    }
    if v.get("preferenceKey")
        .is_some_and(|v| !v.as_str().is_some_and(|s| s.len() <= 64))
    {
        return Err("FEED_CARD".into());
    }
    for field in ["read", "legacy"] {
        if v.get(field).is_some_and(|x| !x.is_boolean()) {
            return Err("FEED_CARD".into());
        }
    }
    if v.get("targetScreen").is_some_and(|x| !x.is_string())
        || v.get("type")
            .is_some_and(|x| !x.as_str().is_some_and(|s| s.len() <= 64))
    {
        return Err("FEED_CARD".into());
    }
    if let Some(localized) = v.get("localized") {
        let fields = localized.as_object().ok_or("FEED_CARD")?;
        if fields.len() != 4
            || ["titleRu", "titleEn", "bodyRu", "bodyEn"]
                .iter()
                .any(|key| !localized[*key].as_str().is_some_and(|s| s.len() <= 4096))
        {
            return Err("FEED_CARD".into());
        }
    }
    if let Some(params) = v.get("params") {
        let params = params.as_object().ok_or("FEED_CARD")?;
        for (key, value) in params {
            if key == "eventId" {
                if !value
                    .as_u64()
                    .is_some_and(|n| n > 0 && n <= 9007199254740991)
                {
                    return Err("FEED_CARD".into());
                }
            } else if ![
                "listingId",
                "inboxId",
                "groupId",
                "transactionId",
                "threadId",
                "pendingThreadId",
                "recipientPubkeyHex",
            ]
            .contains(&key.as_str())
                || !value.as_str().is_some_and(|s| s.len() <= 256)
            {
                return Err("FEED_CARD".into());
            }
        }
    }
    Ok(())
}
fn merge(j: &mut Journal, mut card: Value) -> Result<bool, String> {
    validate_card(&card)?;
    let id = card["id"].as_str().unwrap().to_string();
    if let Some(index) = j.cards.iter().position(|v| v["id"] == id) {
        let previous = &j.cards[index];
        // Verified wallet receipts enrich server cards; server retries cannot
        // overwrite that detail or reset read state/first arrival time.
        if previous["market_proof_version"].as_u64().unwrap_or(0)
            > card["market_proof_version"].as_u64().unwrap_or(0)
        {
            return Ok(false);
        }
        if card["market_proof_version"].as_u64().unwrap_or(0) == 0
            && card.get("localized").is_none()
            && previous.get("localized").is_some()
        {
            card["localized"] = previous["localized"].clone();
        }
        card["read"] = previous["read"].clone();
        card["timestamp"] = previous["timestamp"].clone();
        j.cards[index] = card;
        return Ok(false);
    }
    if j.deleted.contains(&hash(id.as_bytes())) || j.seen.contains(&id) {
        return Ok(false);
    }
    j.seen.push(id);
    if j.seen.len() > 4096 {
        j.seen.remove(0);
    }
    if !card["read"].is_boolean() {
        card["read"] = json!(false);
    }
    j.cards.insert(0, card);
    j.cards.truncate(500);
    // Reserve room for replay tombstones; an oversized future file must never
    // be published and then become unreadable on the next launch.
    let mut bytes = j
        .cards
        .iter()
        .map(|c| serde_json::to_vec(c).map(|b| b.len()).unwrap_or(8192))
        .sum::<usize>();
    while bytes > 1536 * 1024 {
        if let Some(old) = j.cards.pop() {
            bytes = bytes.saturating_sub(serde_json::to_vec(&old).map(|b| b.len()).unwrap_or(0));
        } else {
            break;
        }
    }
    Ok(true)
}
