//! Map authenticated per-transaction facts to notifications. Snapshot reads
//! supply titles/roles/current claim hints, never evidence that a transition occurred.
use super::*;
use market::notification_facts::{address, number, Fact};
#[derive(Clone)]
pub(super) struct Context {
    pub snapshot: market::EventWatchSnapshot,
    pub participants: HashMap<String, Vec<(u8, bool)>>,
    pub title: String,
}
pub(super) fn wallet(raw: &str) -> Result<String, String> {
    let id = blockchain::extract_account_id(raw);
    if id.len() != 64 || id == "0".repeat(64) || !id.bytes().all(|c| c.is_ascii_hexdigit()) {
        return Err("WATCHER_MARKET_ROLE".into());
    }
    if raw
        .split_once("::")
        .is_some_and(|(dapp, _)| !dapp.eq_ignore_ascii_case(blockchain::DAPP_ID))
    {
        return Err("WATCHER_MARKET_ROLE".into());
    }
    Ok(format!(
        "{}::{}",
        blockchain::DAPP_ID,
        id.to_ascii_lowercase()
    ))
}
fn emit(
    fact: &Fact,
    recipient: String,
    preference: &str,
    title_ru: &str,
    title_en: &str,
    body_ru: String,
    body_en: String,
) -> PushEvent {
    let id = format!(
        "market-{}-{}-{}",
        fact.transaction_id, fact.message_id, preference
    );
    let mut event = payment_event(
        recipient,
        preference,
        title_ru,
        title_en,
        body_ru,
        body_en,
        fact.event_id,
        id,
    );
    event.data["eventSignal"] = serde_json::json!(fact.kind);
    event.data["sourceTransactionId"] = serde_json::json!(fact.transaction_id);
    event.data["sourceMessageId"] = serde_json::json!(fact.message_id);
    if let Ok(id) = number(&fact.data, "betId") {
        event.data["betId"] = serde_json::json!(id.to_string());
    }
    event
}
fn other_party(actor: &str, ctx: &Context) -> Result<String, String> {
    let creator = wallet(&ctx.snapshot.creator)?;
    let opponent = wallet(&ctx.snapshot.opponent)?;
    if actor == creator {
        Ok(opponent)
    } else if actor == opponent {
        Ok(creator)
    } else {
        Err("WATCHER_MARKET_ROLE".into())
    }
}
pub(super) fn notifications(
    state: &mut WatcherState,
    active: &HashSet<String>,
    facts: &[Fact],
    contexts: &HashMap<u64, Context>,
) -> Result<Vec<PushEvent>, String> {
    let mut events = Vec::new();
    let mut hints = HashSet::new();
    let mut audiences: HashMap<u64, HashSet<String>> = HashMap::new();
    for (id, ctx) in contexts {
        let audience = audiences.entry(*id).or_default();
        audience.insert(wallet(&ctx.snapshot.creator)?);
        if ctx.snapshot.is_private && !ctx.snapshot.opponent.is_empty() {
            audience.insert(wallet(&ctx.snapshot.opponent)?);
        }
        for owner in ctx.participants.keys() {
            audience.insert(wallet(owner)?);
        }
        if let Some(previous) = state.watched_events.get(id) {
            for owner in previous.participants.keys() {
                audience.insert(wallet(owner)?);
            }
        }
    }
    for fact in facts {
        let ctx = contexts
            .get(&fact.event_id)
            .ok_or("WATCHER_MARKET_CONTEXT")?;
        let audience = audiences.entry(fact.event_id).or_default();
        let title = &ctx.title;
        match fact.kind.as_str() {
            "EventCreated" => {
                if fact.data["isPrivate"] == true {
                    let recipient = address(&fact.data, "opponent")?;
                    if recipient != wallet(&ctx.snapshot.opponent)?
                        || address(&fact.data, "creator")? != wallet(&ctx.snapshot.creator)?
                    {
                        return Err("WATCHER_MARKET_ROLE".into());
                    }
                    audience.insert(recipient.clone());
                    events.push(emit(
                        fact,
                        recipient,
                        "privateBet",
                        "🎲 Приглашение в частное пари",
                        "🎲 Private bet invitation",
                        format!(
                            "Создано приглашение в «{}». Проверьте его текущий статус.",
                            title
                        ),
                        format!(
                            "An invitation to “{}” was created. Check its current status.",
                            title
                        ),
                    ));
                } else {
                    for recipient in active {
                        events.push(emit(
                            fact,
                            recipient.clone(),
                            "newEvent",
                            "🆕 Новое событие",
                            "🆕 New event",
                            format!("Создано событие «{}».", title),
                            format!("“{}” was created.", title),
                        ));
                    }
                }
            }
            "BetPlaced" => {
                audience.insert(address(&fact.data, "owner")?);
            }
            "ListingBought" => {
                let seller = address(&fact.data, "seller")?;
                let buyer = address(&fact.data, "buyer")?;
                audience.insert(seller.clone());
                audience.insert(buyer.clone());
                events.push(emit(fact,buyer,"secondaryPurchase","🛒 Покупка позиции подтверждена","🛒 Position purchase confirmed",format!("Покупка позиции по «{}» подтверждена. Проверьте её текущее состояние в событии.",title),format!("Your purchase of a position in “{}” was confirmed. Check its current status in the event.",title)));
                events.push(emit(fact,seller,"secondarySale","💼 Позиция продана","💼 Position sold",format!("Продажа позиции по «{}» подтверждена. Поступление проверяется отдельно в истории кошелька.",title),format!("A position in “{}” was sold. Check receipt of funds separately in wallet history.",title)));
            }
            "ListingCreated" => {
                let seller = address(&fact.data, "seller")?;
                for recipient in active {
                    if recipient != &seller {
                        let mut e=emit(fact,recipient.clone(),"newSecondaryListing","🛒 Новое предложение","🛒 New listing",format!("По «{}» размещено предложение. Проверьте, доступно ли оно сейчас.",title),format!("A listing for “{}” was created. Check whether it is still available.",title));
                        e.data["type"] = serde_json::json!("new-secondary-listing");
                        e.data["targetScreen"] = serde_json::json!("market-main");
                        e.data["listingId"] =
                            serde_json::json!(number(&fact.data, "betId")?.to_string());
                        events.push(e);
                    }
                }
            }
            "InvitationAccepted" | "InvitationRejected" => {
                let accepted = fact.kind == "InvitationAccepted";
                let actor = address(&fact.data, "opponent")?;
                let recipient = other_party(&actor, ctx)?;
                events.push(emit(
                    fact,
                    recipient,
                    "privateBet",
                    if accepted {
                        "🤝 Приглашение принято"
                    } else {
                        "↩️ Приглашение отклонено"
                    },
                    if accepted {
                        "🤝 Invitation accepted"
                    } else {
                        "↩️ Invitation rejected"
                    },
                    format!(
                        "Приглашение в «{}» {}.",
                        title,
                        if accepted {
                            "принято"
                        } else {
                            "отклонено"
                        }
                    ),
                    format!(
                        "The invitation to “{}” was {}.",
                        title,
                        if accepted { "accepted" } else { "rejected" }
                    ),
                ));
            }
            "ResultProposed" => {
                let actor = address(&fact.data, "actor")?;
                let recipient = other_party(&actor, ctx)?;
                events.push(emit(
                    fact,
                    recipient,
                    "eventResult",
                    "🗳️ Предложен исход пари",
                    "🗳️ Bet result proposed",
                    format!(
                        "По «{}» предложен исход. Откройте пари для проверки.",
                        title
                    ),
                    format!(
                        "A result was proposed for “{}”. Open the bet to review it.",
                        title
                    ),
                ));
            }
            "PublicationRequested" => {
                let recipient = other_party(&address(&fact.data, "actor")?, ctx)?;
                events.push(emit(fact,recipient,"privateBetPublicRequest","🌐 Запрос публикации пари","🌐 Bet publication requested",format!("Собеседник запросил публикацию «{}». Проверьте текущий статус пари.",title),format!("Your opponent requested publication of “{}”. Check the current bet status.",title)));
            }
            "PrivateBetPublished" => {
                for recipient in [
                    wallet(&ctx.snapshot.creator)?,
                    wallet(&ctx.snapshot.opponent)?,
                ] {
                    events.push(emit(
                        fact,
                        recipient,
                        "privateBetPublicRequest",
                        "🌐 Пари стало публичным",
                        "🌐 Bet became public",
                        format!("Публикация «{}» подтверждена.", title),
                        format!("Publication of “{}” was confirmed.", title),
                    ));
                }
                for recipient in active {
                    events.push(emit(
                        fact,
                        recipient.clone(),
                        "newEvent",
                        "🆕 Пари опубликовано",
                        "🆕 Bet published",
                        format!("«{}» стало публичным пари.", title),
                        format!("“{}” became a public bet.", title),
                    ));
                }
            }
            "ResultAnnounced" => {
                let recipients = if ctx.snapshot.is_private {
                    audience.clone()
                } else {
                    let creator = wallet(&ctx.snapshot.creator)?;
                    let mut owners = ctx.participants.keys()
                        .map(|owner| wallet(owner))
                        .collect::<Result<HashSet<_>, _>>()?;
                    owners.remove(&creator);
                    owners
                };
                for recipient in recipients {
                    events.push(emit(
                        fact,
                        recipient,
                        "eventResult",
                        "🏁 Исход объявлен",
                        "🏁 Result announced",
                        format!("По «{}» объявлен исход. До завершения проверки это ещё не подтверждение выплаты.", title),
                        format!("A result was announced for “{}”. This does not yet confirm a payout.", title),
                    ));
                }
            }
            "DisputeOpened" | "EventResolved" | "EventCancelled" | "AdminResolved" => {
                let dispute = fact.kind == "DisputeOpened";
                let cancelled = fact.kind == "EventCancelled"
                    || fact.kind == "AdminResolved" && fact.data["refundAll"] == true;
                let (ru, en, body_ru, body_en) = if dispute {
                    (
                        "⚖️ Открыт спор",
                        "⚖️ Dispute opened",
                        format!("По «{}» зафиксировано открытие спора.", title),
                        format!("A dispute was opened for “{}”.", title),
                    )
                } else if cancelled {
                    ("↩️ Событие отменено","↩️ Event cancelled",format!("Отмена «{}» подтверждена. Проверяйте зачисленные возвраты в истории кошелька.",title),format!("Cancellation of “{}” was confirmed. Check credited refunds in wallet history.",title))
                } else {
                    (
                        "🏁 Решение по событию",
                        "🏁 Event decision",
                        format!(
                            "По «{}» зафиксировано решение. Проверьте исход и выплаты.",
                            title
                        ),
                        format!(
                            "A decision was recorded for “{}”. Check the result and payments.",
                            title
                        ),
                    )
                };
                for recipient in audience.iter() {
                    events.push(emit(
                        fact,
                        recipient.clone(),
                        if dispute { "myDispute" } else { "eventResult" },
                        ru,
                        en,
                        body_ru.clone(),
                        body_en.clone(),
                    ));
                }
                let resolved = fact.kind == "EventResolved" || fact.kind == "AdminResolved";
                if resolved
                    && !cancelled
                    && fact.data["payWinners"] == true
                    && ctx.snapshot.status_code == 5
                    && number(&fact.data, "winner")? == ctx.snapshot.winner as u64
                {
                    for owner in winning_wallets(&ctx.participants, ctx.snapshot.winner) {
                        let recipient = wallet(&owner)?;
                        if hints.insert((fact.event_id, recipient.clone())) {
                            events.push(emit(fact,recipient,"winnings","🎉 Проверьте выигрыш","🎉 Check your winnings",format!("По «{}» есть позиции на выигравшем исходе. Проверьте доступную выплату в событии.",title),format!("You have positions on the winning outcome of “{}”. Check the available payment in the event.",title)));
                        }
                    }
                }
            }
            "ListingCancelled" => {}
            _ => return Err("WATCHER_MARKET_FACT".into()),
        }
    }
    // Cache the current state only after every historical fact has been processed.
    for (id, ctx) in contexts {
        if ctx.snapshot.status_code == 5 || ctx.snapshot.status_code == 6 {
            state.watched_events.remove(id);
        } else {
            state.watched_events.insert(
                *id,
                WatchedEventState {
                    signature: event_signature(&ctx.snapshot),
                    creator: ctx.snapshot.creator.clone(),
                    opponent: ctx.snapshot.opponent.clone(),
                    is_private: ctx.snapshot.is_private,
                    creator_publication_approved: ctx.snapshot.creator_publication_approved,
                    opponent_publication_approved: ctx.snapshot.opponent_publication_approved,
                    participants: ctx.participants.clone(),
                },
            );
        }
    }
    Ok(events)
}
pub(super) async fn process(
    state: &mut WatcherState,
    active: &HashSet<String>,
    transactions: &[serde_json::Value],
) -> Result<Vec<PushEvent>, String> {
    let mut facts = Vec::new();
    for tx in transactions {
        facts.extend(market::notification_facts::decode(tx)?);
    }
    let event_ids = facts.iter().map(|fact| fact.event_id).collect();
    let contexts = market::get_event_watch_contexts(event_ids)
        .await?
        .into_iter()
        .map(|ctx| (ctx.snapshot.id, Context {
            snapshot: ctx.snapshot,
            participants: group_positions(ctx.positions),
            title: ctx.title,
        }))
        .collect();
    notifications(state, active, &facts, &contexts)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_result_notifies_current_stakeholders_once_even_without_active_devices() {
        let creator = format!("0:{}", "a".repeat(64));
        let first = format!("0:{}", "b".repeat(64));
        let second = format!("0:{}", "c".repeat(64));
        let seller = format!("0:{}", "d".repeat(64));
        let observer = format!("0:{}", "e".repeat(64));
        let snapshot = market::EventWatchSnapshot {
            id: 7, creator: creator.clone(), opponent: String::new(), status_code: 3, winner: 1,
            is_private: false, invite_accepted: false, is_published: false,
            creator_publication_approved: false, opponent_publication_approved: false,
        };
        let previous = Context {
            snapshot: snapshot.clone(),
            participants: HashMap::from([(seller, vec![(1, false)])]),
            title: "Public event".into(),
        };
        let current = Context {
            snapshot,
            participants: HashMap::from([
                (creator, vec![(1, false)]),
                (first.clone(), vec![(1, false), (2, false)]),
                (second.clone(), vec![(2, false)]),
            ]),
            title: previous.title.clone(),
        };
        let fact = Fact {
            message_id: "1".repeat(64), transaction_id: "2".repeat(64), event_id: 7,
            kind: "ResultAnnounced".into(),
            data: serde_json::json!({"winner": 1, "coolingEnd": 1800000000}),
        };
        let mut state = WatcherState::default();
        notifications(&mut state, &HashSet::new(), &[], &HashMap::from([(7, previous)])).unwrap();
        let active = HashSet::from([wallet(&observer).unwrap(), wallet(&first).unwrap()]);
        let contexts = HashMap::from([(7, current)]);
        let events = notifications(&mut state, &active, std::slice::from_ref(&fact), &contexts).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events.iter().map(|event| event.wallet_address.clone()).collect::<HashSet<_>>(),
            HashSet::from([wallet(&first).unwrap(), wallet(&second).unwrap()]));
        for event in &events {
            assert_eq!(event.preference_key, "eventResult");
            assert_eq!(event.data["targetScreen"], "market-event");
            assert_eq!(event.data["eventId"], "7");
            assert_eq!(event.data["notificationId"], events[0].data["notificationId"]);
        }
    }
}
