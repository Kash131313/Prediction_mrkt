//! Серверный наблюдатель за публичными событиями Ackinacki.
//!
//! Он не знает seed-фраз, паролей, содержимого сообщений и FCM-токенов.
//! Наблюдатель читает только публичное состояние блокчейна, а media-server
//! сам сопоставляет адрес кошелька с устройствами и отправляет FCM.

#[allow(dead_code)]
#[path = "../blockchain.rs"]
mod blockchain;
#[allow(dead_code)]
#[path = "../exchange.rs"]
mod exchange;
#[allow(dead_code)]
#[path = "../market.rs"]
mod market;

// Shared durable writes are also used by the market operation journal.
#[allow(dead_code)]
#[path = "../atomic_file.rs"]
mod atomic_file;
#[allow(dead_code)]
#[path = "../operation_scope.rs"]
mod operation_scope;

use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
    time::{Duration, Instant},
};

const DEFAULT_SERVER_URL: &str = "http://127.0.0.1:3001";
const DEFAULT_SECRET_FILE: &str = "/srv/media/secrets/chain-watcher.secret";
const DEFAULT_STATE_FILE: &str = "/srv/media/push/chain-watcher-state.json";
// Наблюдатель ждёт подтверждения в блокчейне, затем проверяет его не реже
// раза в 5 секунд. Общий лимитер `graphql_query` по-прежнему жёстко держит
// максимум три GraphQL-чтения в секунду с IP сервера.
const POLL_SECONDS: u64 = 5;
// Новые события и листинги не требуют секундной срочности. Проверяем их раз
// в полминуты, а персональные переводы и активные события — на каждом цикле.
const DISCOVERY_POLL_EVERY: u64 = 6;

// `blockchain.rs` используется и приложением, и этим отдельным бинарником.
// В приложении эти функции находятся в `lib.rs`; watcher оставляет прокси
// выключенным и при отсутствии URL штатно читает официальную ноду напрямую.
pub(crate) fn require_media_server_url() -> Result<&'static str, String> {
    match option_env!("MEDIA_SERVER_URL") {
        Some(url) if !url.is_empty() => Ok(url),
        _ => Err("MEDIA_SERVER_URL не задан для watcher".to_string()),
    }
}

pub(crate) fn resolve_url(base: &str, raw: &str) -> Result<String, String> {
    if raw.trim().is_empty() {
        return Err("Пустой URL".to_string());
    }
    if raw.starts_with("http://") || raw.starts_with("https://") {
        return Ok(raw.to_string());
    }
    reqwest::Url::parse(base)
        .map_err(|e| format!("Неверный базовый URL '{}': {}", base, e))?
        .join(raw)
        .map(|url| url.to_string())
        .map_err(|e| format!("Не удалось собрать URL '{}': {}", raw, e))
}

#[derive(Debug, Deserialize)]
struct WalletListResponse {
    wallets: Vec<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreatorReminder {
    wallet_address: String,
    event_id: u64,
}

#[derive(Debug, Deserialize)]
struct CreatorReminderResponse {
    reminders: Vec<CreatorReminder>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PushEvent {
    wallet_address: String,
    preference_key: String,
    title_ru: String,
    title_en: String,
    body_ru: String,
    body_en: String,
    channel_id: String,
    data: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct DispatchRequest<'a> {
    events: &'a [PushEvent],
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DispatchResult {
    stored: bool,
    notification_id: String,
    preference_key: String,
    delivered: usize,
    failed: usize,
}

#[derive(Debug, Deserialize)]
struct DispatchResponse {
    version: u8,
    ok: bool,
    accepted: usize,
    results: Vec<DispatchResult>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct WalletState {
    initialized: bool,
    tx_ids: Vec<String>,
    invitation_ids: Vec<u64>,
    sold_bet_ids: Vec<u64>,
    event_states: HashMap<u64, String>,
    // (creatorPublicationApproved, opponentPublicationApproved) на момент
    // прошлого опроса — отдельное измерение от event_states выше (запрос на
    // публикацию приватного пари не связан со спором/рефандом/результатом).
    // #[serde(default)] — поле новое, старые файлы состояния на сервере
    // его не содержат.
    #[serde(default)]
    publication_flags: HashMap<u64, (bool, bool)>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct WatcherState {
    wallets: HashMap<String, WalletState>,
    #[serde(default)]
    creator_deadline_notified: HashSet<String>,
    #[serde(default)]
    creator_verified_deadlines: HashMap<u64, u32>,
    // Последний ID, который увидел наблюдатель. Первый запуск только
    // запоминает текущую границу и не рассылает старые события как новые.
    #[serde(default)]
    last_seen_event_id: u64,
    // Снимок активных листингов. Первый запуск запоминает уже существующие
    // позиции, чтобы не прислать пользователям лавину старых уведомлений.
    #[serde(default)]
    active_listing_ids: HashSet<u64>,
    #[serde(default)]
    secondary_listings_initialized: bool,
    /// Маркер последней транзакции PM5. Пока он не изменился, состояние
    /// событий на контракте тоже не могло измениться — повторно их не читаем.
    #[serde(default)]
    market_marker: String,
    #[serde(default)]
    market_initialized: bool,
    #[serde(default)]
    watched_events: HashMap<u64, WatchedEventState>,
    #[serde(default)]
    poll_number: u64,
    /// Курсор общего потока сети. При первом включении он ставится на текущую
    /// точку без рассылки старых операций, далее сдвигается только после
    /// успешной обработки и доставки уведомлений.
    #[serde(default)]
    global_cursor: String,
    #[serde(default)]
    global_cursor_initialized: bool,
    /// Independently checkpoint each watched account, preserving the legacy
    /// global cursor as the migration lower bound. No whole-network replay.
    #[serde(default)]
    account_cursors: HashMap<String,String>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize)]
struct WatchedEventState {
    signature: String,
    creator: String,
    opponent: String,
    is_private: bool,
    creator_publication_approved: bool,
    opponent_publication_approved: bool,
    /// Текущие владельцы позиций: нужны только для адресной рассылки по
    /// одному событию, а не для обхода всех зарегистрированных кошельков.
    #[serde(default, deserialize_with = "read_participants")]
    participants: HashMap<String, Vec<(u8, bool)>>,
}

#[derive(Debug, Default)]
struct CursorChanges {
    wallets: HashSet<String>,
    credits: Vec<PushEvent>,
    market_marker: Option<String>,
    market_transactions: Vec<serde_json::Value>,
    scanned_transactions: usize,
    pages: usize,
    has_backlog: bool,
}

fn validate_mode() -> Result<(), String> {
    match std::env::var("CHAIN_WATCHER_MODE") {
        Err(std::env::VarError::NotPresent) => Ok(()),
        Ok(mode) if mode == "cursor" => Ok(()),
        _ => Err(
            "Unsupported CHAIN_WATCHER_MODE; use cursor. Legacy recent-window polling is disabled."
                .into(),
        ),
    }
}

fn read_secret() -> Result<String, String> {
    let path = std::env::var("CHAIN_WATCHER_SECRET_FILE")
        .unwrap_or_else(|_| DEFAULT_SECRET_FILE.to_string());
    let value = fs::read_to_string(&path)
        .map_err(|e| format!("не удалось прочитать секрет наблюдателя {}: {}", path, e))?;
    let value = value.trim().to_string();
    if value.len() < 32 {
        return Err("секрет наблюдателя слишком короткий".to_string());
    }
    Ok(value)
}

fn state_path() -> String {
    std::env::var("CHAIN_WATCHER_STATE_FILE").unwrap_or_else(|_| DEFAULT_STATE_FILE.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct WatcherJournal {
    version: u32,
    state: WatcherState,
    pending: Option<PendingCycle>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PendingCycle {
    next_state: WatcherState,
    events: Vec<PushEvent>,
}
impl Default for WatcherJournal {
    fn default() -> Self {
        Self {
            version: 2,
            state: WatcherState::default(),
            pending: None,
        }
    }
}
fn load_state(path: &str) -> Result<WatcherJournal, String> {
    let Some(bytes) = atomic_file::read_private(Path::new(path), 64 * 1024 * 1024)
        .map_err(|_| "WATCHER_STATE_READ")?
    else {
        return Ok(WatcherJournal::default());
    };
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "WATCHER_STATE_CORRUPT")?;
    let journal = if value.get("version").is_some() {
        serde_json::from_value::<WatcherJournal>(value).map_err(|_| "WATCHER_STATE_CORRUPT")?
    } else {
        if !value.get("wallets").is_some_and(|v| v.is_object()) {
            return Err("WATCHER_STATE_CORRUPT".into());
        }
        WatcherJournal {
            state: serde_json::from_value(value).map_err(|_| "WATCHER_STATE_CORRUPT")?,
            ..Default::default()
        }
    };
    if journal.version != 2 {
        return Err("WATCHER_STATE_VERSION".into());
    }
    validate_journal(&journal)?;
    Ok(journal)
}
fn validate_journal(journal: &WatcherJournal) -> Result<(), String> {
    let mut states = vec![&journal.state];
    if let Some(pending) = &journal.pending {
        if pending.events.is_empty() {
            return Err("WATCHER_STATE_CORRUPT".into());
        }
        states.push(&pending.next_state);
        let mut ids = HashSet::new();
        for event in &pending.events {
            let id = event.data["notificationId"]
                .as_str()
                .filter(|id| !id.is_empty() && id.len() <= 256)
                .ok_or("WATCHER_STATE_CORRUPT")?;
            if event.wallet_address.is_empty()
                || event.preference_key.is_empty()
                || !ids.insert((
                    event.wallet_address.clone(),
                    event.preference_key.clone(),
                    id.to_owned(),
                ))
            {
                return Err("WATCHER_STATE_CORRUPT".into());
            }
        }
    }
    for state in states {
        if std::iter::once(&state.global_cursor).chain(state.account_cursors.values()).any(|c|c.len()>512 || c.chars().any(char::is_control)) {
            return Err("WATCHER_STATE_CORRUPT".into());
        }
    }
    Ok(())
}
fn save_state(path: &str, journal: &WatcherJournal) -> Result<(), String> {
    validate_journal(journal)?;
    let parent = Path::new(path).parent().ok_or("WATCHER_STATE_PATH")?;
    fs::create_dir_all(parent).map_err(|_| "WATCHER_STATE_WRITE")?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
            .map_err(|_| "WATCHER_STATE_WRITE")?;
    }
    let bytes = serde_json::to_vec(journal).map_err(|_| "WATCHER_STATE_WRITE")?;
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("WATCHER_STATE_LIMIT".into());
    }
    atomic_file::write_private(Path::new(path), &bytes).map_err(|e| atomic_file::error_code(&e))
}
fn persist_candidate(
    path: &str,
    current: &mut WatcherJournal,
    candidate: WatcherJournal,
) -> Result<(), String> {
    save_state(path, &candidate)?;
    *current = candidate;
    Ok(())
}
fn limit_push_text(text: &str, max_units: usize) -> String {
    let mut units = 0;
    text.chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= max_units
        })
        .collect()
}

fn prepared(
    state: WatcherState,
    next_state: WatcherState,
    mut events: Vec<PushEvent>,
) -> WatcherJournal {
    for event in &mut events {
        event.title_ru = limit_push_text(&event.title_ru, 140);
        event.title_en = limit_push_text(&event.title_en, 140);
        event.body_ru = limit_push_text(&event.body_ru, 500);
        event.body_en = limit_push_text(&event.body_en, 500);
    }
    if events.is_empty() {
        WatcherJournal {
            version: 2,
            state: next_state,
            pending: None,
        }
    } else {
        WatcherJournal {
            version: 2,
            state,
            pending: Some(PendingCycle { next_state, events }),
        }
    }
}
fn pending_batch_len(events: &[PushEvent]) -> Result<usize, String> {
    // Express permits 128 KiB. Count actual UTF-8 JSON bytes, not characters.
    let mut size = 13;
    let mut count = 0;
    for event in events.iter().take(100) {
        let bytes = serde_json::to_vec(event)
            .map_err(|_| "WATCHER_DISPATCH_BODY")?
            .len()
            + 1;
        if size + bytes > 120 * 1024 {
            break;
        }
        size += bytes;
        count += 1;
    }
    if count == 0 {
        Err("WATCHER_DISPATCH_BODY".into())
    } else {
        Ok(count)
    }
}

fn acknowledged_batch(
    journal: &WatcherJournal,
    response: &DispatchResponse,
) -> Result<WatcherJournal, String> {
    let mut candidate = journal.clone();
    let pending = candidate.pending.as_mut().ok_or("WATCHER_NO_PENDING")?;
    let count = pending_batch_len(&pending.events)?;
    validate_dispatch_response(&pending.events[..count], response)?;
    for (event, result) in pending.events[..count].iter().zip(&response.results) {
        if event.preference_key == "creatorDeadline" && result.stored {
            if let Some(id) = event.data["eventId"].as_str() {
                pending.next_state.creator_deadline_notified.insert(format!(
                    "{}:{}",
                    event.wallet_address.to_ascii_lowercase(),
                    id
                ));
            }
        }
    }
    pending.events.drain(..count);
    if pending.events.is_empty() {
        candidate.state = pending.next_state.clone();
        candidate.pending = None;
    }
    Ok(candidate)
}

fn api_url(path: &str) -> String {
    let base = std::env::var("CHAIN_WATCHER_SERVER_URL")
        .unwrap_or_else(|_| DEFAULT_SERVER_URL.to_string());
    format!("{}{}", base.trim_end_matches('/'), path)
}

async fn registered_wallets(client: &reqwest::Client, secret: &str) -> Result<Vec<String>, String> {
    let response = client
        .get(api_url("/api/internal/chain-watcher/wallets"))
        .header("x-acki-watcher-secret", secret)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json::<WalletListResponse>()
        .await
        .map_err(|e| e.to_string())?;
    Ok(response.wallets)
}

async fn creator_reminders(
    client: &reqwest::Client,
    secret: &str,
) -> Result<Vec<CreatorReminder>, String> {
    client
        .get(api_url(
            "/api/internal/chain-watcher/creator-event-reminders",
        ))
        .header("x-acki-watcher-secret", secret)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .error_for_status()
        .map_err(|e| e.to_string())?
        .json::<CreatorReminderResponse>()
        .await
        .map(|response| response.reminders)
        .map_err(|e| e.to_string())
}

async fn dispatch_events(
    client: &reqwest::Client,
    secret: &str,
    events: Vec<PushEvent>,
) -> Result<DispatchResponse, String> {
    let mut combined = DispatchResponse {
        version: 2,
        ok: true,
        accepted: 0,
        results: Vec::new(),
    };
    for batch in events.chunks(100) {
        let response = client
            .post(api_url("/api/internal/chain-watcher/dispatch"))
            .header("x-acki-watcher-secret", secret)
            .json(&DispatchRequest { events: batch })
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if response.status().as_u16() == 503 || response.status().as_u16() == 429 {
            // FCM requires backoff for service outages and quota exhaustion.
            // Do not commit the cursor: the next pass will replay this range.
            tokio::time::sleep(Duration::from_secs(60)).await;
            return Err("Push dispatch temporarily unavailable; cursor retained".into());
        }
        let response = response
            .error_for_status()
            .map_err(|e| e.to_string())?
            .json::<DispatchResponse>()
            .await
            .map_err(|e| e.to_string())?;
        validate_dispatch_response(batch, &response)?;
        combined.accepted += response.accepted;
        combined.results.extend(response.results);
    }
    Ok(combined)
}

fn validate_dispatch_response(
    events: &[PushEvent],
    response: &DispatchResponse,
) -> Result<(), String> {
    if response.version!=2 || !response.ok || response.accepted != events.len() || response.results.len() != events.len() {
        return Err("Incomplete push acknowledgement; cursor retained".into());
    }
    for (event, result) in events.iter().zip(&response.results) {
        if !result.stored || result.failed != 0
            || result.preference_key != event.preference_key
            || Some(result.notification_id.as_str())
                != event.data.get("notificationId").and_then(|id| id.as_str())
        {
            return Err("Mismatched or failed push acknowledgement; cursor retained".into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod dispatch_tests {
    use super::*;

    fn event() -> PushEvent {
        PushEvent {
            wallet_address: "test-wallet".into(),
            preference_key: "incomingTransfer".into(),
            title_ru: String::new(),
            title_en: String::new(),
            body_ru: "test".into(),
            body_en: "test".into(),
            channel_id: "acki_system".into(),
            data: serde_json::json!({"notificationId": "test-1"}),
        }
    }

    fn response(id: &str, failed: usize) -> DispatchResponse {
        DispatchResponse {
        version: 2,
            ok: true,
            accepted: 1,
            results: vec![DispatchResult {
        stored: true,
                notification_id: id.into(),
                preference_key: "incomingTransfer".into(),
                delivered: 1,
                failed,
            }],
        }
    }

    #[test]
    fn only_complete_matching_acknowledgement_allows_cursor_progress() {
        assert!(validate_dispatch_response(&[event()], &response("test-1", 0)).is_ok());
        assert!(validate_dispatch_response(&[event()], &response("test-1", 1)).is_err());
        assert!(validate_dispatch_response(&[event()], &response("other-event", 0)).is_err());
        assert!(validate_dispatch_response(&[event(), event()], &response("test-1", 0)).is_err());
    }

    #[test]
    fn old_server_response_cannot_silently_advance_cursor() {
        assert!(serde_json::from_value::<DispatchResponse>(serde_json::json!({
            "results": [{"notificationId": "test-1", "preferenceKey": "incomingTransfer", "delivered": 0}]
        })).is_err());
    }
}

fn event_payload(target_screen: &str, event_id: u64, notification_id: String) -> serde_json::Value {
    serde_json::json!({
        "type": "market",
        "targetScreen": target_screen,
        "eventId": event_id.to_string(),
        "notificationId": notification_id,
    })
}

fn transfer_description(tx: &blockchain::TxRecord) -> String {
    [
        (tx.nackl.as_str(), "NACKL"),
        (tx.shell.as_str(), "SHELL"),
        (tx.usdc.as_str(), "USDC"),
    ]
    .into_iter()
    .filter(|(value, _)| !value.is_empty())
    .map(|(value, symbol)| format!("{} {}", value, symbol))
    .collect::<Vec<_>>()
    .join(" · ")
}

// `is_incoming` показывает только направление технического сообщения в
// блокчейне. Для уведомления о поступлении важен именно баланс пользователя:
// операция с минусом не должна становиться «Новым поступлением».
fn is_actual_incoming_credit(tx: &blockchain::TxRecord) -> bool {
    if !tx.history_verified
        || tx.delivery_status != "credited"
        || !tx.is_incoming
        || tx.comment == "Перевод себе"
    {
        return false;
    }
    let amounts = [tx.nackl.as_str(), tx.shell.as_str(), tx.usdc.as_str()];
    amounts
        .iter()
        .any(|value| value.trim_start().starts_with('+'))
        && !amounts
            .iter()
            .any(|value| value.trim_start().starts_with('-'))
}

async fn inspect_wallet(wallet: &str, state: &mut WalletState) -> Vec<PushEvent> {
    let first_scan = !state.initialized;
    let mut events = Vec::new();

    match blockchain::get_account_transactions(wallet, 20, false).await {
        Ok(transactions) => {
            let incoming: Vec<_> = transactions
                .into_iter()
                .filter(|tx| tx.is_incoming && is_actual_incoming_credit(tx))
                .collect();
            if !first_scan {
                for tx in incoming.iter().filter(|tx| !state.tx_ids.contains(&tx.id)) {
                    let amount = transfer_description(tx);
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "incomingTransfer".to_string(),
                        title_ru: "💰 Новое поступление".to_string(),
                        title_en: "💰 Incoming transfer".to_string(),
                        body_ru: if amount.is_empty() {
                            "Баланс кошелька обновился".to_string()
                        } else {
                            amount.clone()
                        },
                        body_en: if amount.is_empty() {
                            "Your wallet balance was updated".to_string()
                        } else {
                            amount
                        },
                        channel_id: "acki_market".to_string(),
                        data: serde_json::json!({
                            "type": "incoming-transfer",
                            "targetScreen": "notifications-center",
                            "notificationId": format!("chain-tx-{}", tx.id),
                        }),
                    });
                }
            }
            state.tx_ids = incoming.into_iter().map(|tx| tx.id).take(40).collect();
        }
        Err(error) => eprintln!("[watcher] transactions {}: {}", wallet, error),
    }

    match market::get_private_invitation_ids(wallet, 0, 50).await {
        Ok(page) => {
            if !first_scan {
                for id in page
                    .ids
                    .iter()
                    .filter(|id| !state.invitation_ids.contains(id))
                {
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "privateBet".to_string(),
                        title_ru: "🎲 Новое частное пари".to_string(),
                        title_en: "🎲 New private bet".to_string(),
                        body_ru: format!("Появилось приглашение в частное пари #{}", id),
                        body_en: format!("You received an invitation to private bet #{}", id),
                        channel_id: "acki_market".to_string(),
                        data: serde_json::json!({
                            "type": "private-bet",
                            "targetScreen": "market-main",
                            "notificationId": format!("private-bet-{}", id),
                        }),
                    });
                }
            }
            state.invitation_ids = page.ids;
        }
        Err(error) => eprintln!("[watcher] invitations {}: {}", wallet, error),
    }

    match market::get_user_sold_positions(wallet).await {
        Ok(positions) => {
            let sold_ids: Vec<u64> = positions.iter().map(|position| position.bet_id).collect();
            if !first_scan {
                for position in positions
                    .iter()
                    .filter(|position| !state.sold_bet_ids.contains(&position.bet_id))
                {
                    let title = if position.event_title.is_empty() {
                        "Позиция"
                    } else {
                        &position.event_title
                    };
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "secondarySale".to_string(),
                        title_ru: "💱 Вашу ставку купили".to_string(),
                        title_en: "💱 Your position was sold".to_string(),
                        body_ru: format!("{} · {}", title, position.outcome_label),
                        body_en: format!("{} · {}", title, position.outcome_label),
                        channel_id: "acki_market".to_string(),
                        data: serde_json::json!({
                            "type": "secondary-sale",
                            "targetScreen": "market-main",
                            "notificationId": format!("secondary-sale-{}", position.bet_id),
                        }),
                    });
                }
            }
            state.sold_bet_ids = sold_ids;
        }
        Err(error) => eprintln!("[watcher] sold positions {}: {}", wallet, error),
    }

    match market::get_user_positions(wallet).await {
        Ok(positions) => {
            let mut per_event: HashMap<u64, Vec<(u8, bool)>> = HashMap::new();
            for position in positions {
                per_event
                    .entry(position.event_id)
                    .or_default()
                    .push((position.outcome_index, position.claimed));
            }
            for (event_id, positions) in per_event {
                let event = match market::get_event(event_id).await {
                    Ok(event) => event,
                    Err(error) => {
                        eprintln!("[watcher] event {}: {}", event_id, error);
                        continue;
                    }
                };
                let title = if event.title.is_empty() {
                    format!("Событие #{}", event_id)
                } else {
                    event.title.clone()
                };

                // Приватное пари — одна из сторон предложила сделать его
                // публичным (requestPublication). Отдельное измерение от
                // статуса события ниже — проверяем и обновляем состояние
                // независимо, чтобы не потерять его из-за continue ниже,
                // если сам статус события (спор/рефанд/результат) не менялся.
                if event.is_private && !event.is_published {
                    let is_creator = wallet.eq_ignore_ascii_case(&event.creator);
                    let is_opponent = wallet.eq_ignore_ascii_case(&event.opponent);
                    if is_creator || is_opponent {
                        let current = (
                            event.creator_publication_approved,
                            event.opponent_publication_approved,
                        );
                        let previous_flags = state.publication_flags.insert(event_id, current);
                        let their_now = if is_creator { current.1 } else { current.0 };
                        let their_before = previous_flags
                            .map(|p| if is_creator { p.1 } else { p.0 })
                            .unwrap_or(false);
                        if !first_scan && !their_before && their_now {
                            events.push(PushEvent {
                                wallet_address: wallet.to_string(),
                                preference_key: "privateBetPublicRequest".to_string(),
                                title_ru: "🌐 Хотят сделать пари публичным".to_string(),
                                title_en: "🌐 Public bet requested".to_string(),
                                body_ru: format!(
                                    "Собеседник предложил сделать «{}» публичным пари",
                                    title
                                ),
                                body_en: format!(
                                    "Your opponent proposed making “{}” a public bet",
                                    title
                                ),
                                channel_id: "acki_market".to_string(),
                                data: event_payload(
                                    "market-event",
                                    event_id,
                                    format!("pub-request-{}-{}-{}", event_id, current.0, current.1),
                                ),
                            });
                        }
                    }
                }

                let signature = format!(
                    "{}:{}:{}:{}",
                    event.status_code, event.winner, event.cancelled, event.disputed
                );
                let previous = state.event_states.insert(event_id, signature.clone());
                if first_scan || previous.as_deref() == Some(signature.as_str()) {
                    continue;
                }
                if event.disputed {
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "myDispute".to_string(),
                        title_ru: "⚖️ Спор по вашему событию".to_string(),
                        title_en: "⚖️ Event dispute".to_string(),
                        body_ru: format!("{} перешло в спор", title),
                        body_en: format!("{} entered a dispute", title),
                        channel_id: "acki_market".to_string(),
                        data: event_payload(
                            "market-event",
                            event_id,
                            format!("dispute-{}-{}", event_id, signature),
                        ),
                    });
                } else if event.cancelled {
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "eventResult".to_string(),
                        title_ru: "↩️ Рефанд по событию".to_string(),
                        title_en: "↩️ Event refund".to_string(),
                        body_ru: format!("{} отменено, ставки возвращаются", title),
                        body_en: format!("{} was cancelled; bets are being returned", title),
                        channel_id: "acki_market".to_string(),
                        data: event_payload(
                            "market-event",
                            event_id,
                            format!("refund-{}-{}", event_id, signature),
                        ),
                    });
                } else if event.resolved {
                    events.push(PushEvent {
                        wallet_address: wallet.to_string(),
                        preference_key: "eventResult".to_string(),
                        title_ru: "🏁 Результат события".to_string(),
                        title_en: "🏁 Event result".to_string(),
                        body_ru: format!("{} завершено. Проверьте исход и выплаты", title),
                        body_en: format!("{} is complete. Check the result and payouts", title),
                        channel_id: "acki_market".to_string(),
                        data: event_payload(
                            "market-event",
                            event_id,
                            format!("result-{}-{}", event_id, signature),
                        ),
                    });
                    let has_unclaimed_winner = positions
                        .iter()
                        .any(|(outcome, claimed)| *outcome == event.winner && !claimed);
                    if has_unclaimed_winner {
                        events.push(PushEvent {
                            wallet_address: wallet.to_string(),
                            preference_key: "winnings".to_string(),
                            title_ru: "🎉 Доступен выигрыш".to_string(),
                            title_en: "🎉 Winnings available".to_string(),
                            body_ru: format!("По событию «{}» можно получить выигрыш", title),
                            body_en: format!("You can claim winnings for “{}”", title),
                            channel_id: "acki_market".to_string(),
                            data: event_payload(
                                "market-event",
                                event_id,
                                format!("winnings-{}-{}", event_id, signature),
                            ),
                        });
                    }
                }
            }
        }
        Err(error) => eprintln!("[watcher] positions {}: {}", wallet, error),
    }

    state.initialized = true;
    events
}

/// Лёгкая персональная часть cursor-watcher: общий поток уже подтвердил, что
/// этот кошелёк изменился. Поэтому читаем его историю только сейчас, без
/// отдельного запроса-маркера для каждого кошелька в каждом цикле.
async fn inspect_wallet_transfers_after_change(
    wallet: &str,
    state: &mut WalletState,
) -> Result<Vec<PushEvent>, String> {
    let first_scan = !state.initialized;
    let mut events = Vec::new();
    let transactions = blockchain::get_account_transactions(wallet, 20, false)
        .await
        .map_err(|error| format!("transactions {}: {}", wallet, error))?;
    let incoming: Vec<_> = transactions
        .into_iter()
        .filter(|tx| tx.is_incoming && is_actual_incoming_credit(tx))
        .collect();
    if !first_scan {
        for tx in incoming.iter().filter(|tx| !state.tx_ids.contains(&tx.id)) {
            let amount = transfer_description(tx);
            events.push(PushEvent {
                wallet_address: wallet.to_string(),
                preference_key: "incomingTransfer".to_string(),
                title_ru: "💰 Новое поступление".to_string(),
                title_en: "💰 Incoming transfer".to_string(),
                body_ru: if amount.is_empty() {
                    "Баланс кошелька обновился".to_string()
                } else {
                    amount.clone()
                },
                body_en: if amount.is_empty() {
                    "Your wallet balance was updated".to_string()
                } else {
                    amount
                },
                channel_id: "acki_market".to_string(),
                data: serde_json::json!({
                    "type": "incoming-transfer",
                    "targetScreen": "wallet-history",
                    "transactionId": tx.id,
                    "notificationId": format!("tx-{}", tx.id),
                }),
            });
        }
    }
    state.tx_ids = incoming.into_iter().map(|tx| tx.id).take(40).collect();
    state.initialized = true;
    Ok(events)
}

fn incoming_transfer_event(wallet: &str, tx: &blockchain::TxRecord) -> PushEvent {
    let amount = transfer_description(tx);
    PushEvent {
        wallet_address: wallet.into(),
        preference_key: "incomingTransfer".into(),
        title_ru: "💰 Новое поступление".into(),
        title_en: "💰 Incoming transfer".into(),
        body_ru: amount.clone(),
        body_en: amount,
        channel_id: "acki_market".into(),
        data: serde_json::json!({"type":"incoming-transfer","targetScreen":"wallet-history","transactionId":tx.id,"notificationId":format!("tx-{}",tx.id)}),
    }
}
async fn inspect_global_cursor_with<F, Fut, D>(
    active: &HashSet<String>,
    state: &mut WatcherState,
    until: u32,
    mut fetch: F,
    mut decode: D,
) -> Result<CursorChanges, String>
where
    F: FnMut(String, u32) -> Fut,
    Fut: std::future::Future<Output = Result<blockchain::GlobalTransactionPage, String>>,
    D: FnMut(&str, &serde_json::Value) -> Result<Option<blockchain::TxRecord>, String>,
{
    let mut wallet_index: HashMap<String, Vec<String>> = HashMap::new();
    for wallet in active {
        wallet_index
            .entry(blockchain::extract_account_id(wallet).to_ascii_lowercase())
            .or_default()
            .push(wallet.clone());
    }
    let mut changes = CursorChanges::default();
    let mut cursor = state.global_cursor.clone();
    let mut seen = HashSet::new();
    for _ in 0..3 {
        let page = fetch(cursor.clone(), until).await?;
        changes.pages += 1;
        if page.has_next_page && page.transactions.is_empty() {
            return Err("WATCHER_CURSOR_READ".into());
        }
        for tx in page.transactions {
            if tx.cursor == cursor || !seen.insert(tx.cursor.clone()) {
                return Err("WATCHER_CURSOR_READ".into());
            }
            changes.scanned_transactions += 1;
            let raw = tx.transaction["account_addr"]
                .as_str()
                .ok_or("WATCHER_CURSOR_READ")?;
            if (wallet_index.contains_key(&tx.account_id) || tx.account_id == blockchain::DAPP_ID)
                && !raw.contains("::")
            {
                return Err("WATCHER_ACCOUNT_SCOPE_UNKNOWN".into());
            }
            let current_dapp = raw
                .split_once("::")
                .is_some_and(|(dapp, _)| dapp.eq_ignore_ascii_case(blockchain::DAPP_ID));
            if current_dapp && tx.account_id == blockchain::DAPP_ID {
                changes.market_marker = Some(tx.id.clone());
                changes.market_transactions.push(tx.transaction.clone());
            }
            if current_dapp {
                if let Some(wallets) = wallet_index.get(&tx.account_id) {
                    for wallet in wallets {
                        if let Some(credit) = decode(wallet, &tx.transaction)? {
                            if credit.is_incoming && is_actual_incoming_credit(&credit) {
                                changes
                                    .credits
                                    .push(incoming_transfer_event(wallet, &credit));
                            }
                        }
                        changes.wallets.insert(wallet.clone());
                    }
                }
            }
            cursor = tx.cursor;
        }
        changes.has_backlog = page.has_next_page;
        if !page.has_next_page {
            break;
        }
    }
    state.global_cursor = cursor;
    Ok(changes)
}
/// Only finalized ranges may advance; the exact credited message is decoded
/// from each watched transaction, never reconstructed from a recent window.
async fn inspect_global_cursor(
    active: &HashSet<String>,
    state: &mut WatcherState,
) -> Result<CursorChanges, String> {
    let until = blockchain::get_finalized_timestamp().await?;
    if !state.global_cursor_initialized {
        state.global_cursor = blockchain::get_latest_global_transaction_cursor(until).await?;
        state.global_cursor_initialized = true;
        return Ok(CursorChanges::default());
    }
    inspect_scoped_cursors_with(active,state,until,
        |account,cursor,end| async move {blockchain::chain_cursor::get_scoped_transactions_after(&account,&cursor,end).await},
        blockchain::wallet_history::verified_incoming_transaction).await
}

// Positive receipts may be Finalized ahead of the node's conservative global
// frontier. Read them promptly, but NEVER advance a completeness cursor from
// this window or use missing rows as proof of failure. Stable catch-up will
// see them again and dispatch the identical idempotent event ID/payload.
async fn inspect_live_credits_with<F,Fut,D>(active:&HashSet<String>,state:&WatcherState,until:u32,mut fetch:F,mut decode:D)->Result<Vec<PushEvent>,String>
where F:FnMut(String,String,u32)->Fut,
      Fut:std::future::Future<Output=Result<blockchain::GlobalTransactionPage,String>>,
      D:FnMut(&str,&serde_json::Value)->Result<Option<blockchain::TxRecord>,String> {
    if !state.global_cursor_initialized {return Ok(Vec::new());}
    let mut events=Vec::new();
    let mut targets:Vec<_>=active.iter().cloned().collect();targets.sort();
    for account in targets {
        let mut cursor=state.account_cursors.get(&account).unwrap_or(&state.global_cursor).clone();
        let mut seen=HashSet::new();
        for _ in 0..3 {
            let page=fetch(account.clone(),cursor.clone(),until).await?;
            if page.has_next_page && page.transactions.is_empty(){return Err("WATCHER_CURSOR_READ".into());}
            for tx in page.transactions {
                if tx.cursor==cursor || !seen.insert(tx.cursor.clone()) || !tx.account_id.eq_ignore_ascii_case(&blockchain::extract_account_id(&account))
                    || tx.transaction["account_addr"]!=format!("{}::{}",blockchain::DAPP_ID,tx.account_id){return Err("WATCHER_ACCOUNT_SCOPE_UNKNOWN".into());}
                // Proposed/preliminary transactions cannot generate alerts.
                if tx.transaction["status_name"]=="Finalized" {
                    if let Some(credit)=decode(&account,&tx.transaction)? {
                        if credit.is_incoming && is_actual_incoming_credit(&credit){events.push(incoming_transfer_event(&account,&credit));}
                    }
                }
                cursor=tx.cursor;
            }
            if !page.has_next_page {break;}
        }
    }
    Ok(events)
}

// A positive PM fact is independently proved from a Finalized transaction BOC.
// This overlapping window is advisory: it never advances the durable safe
// cursor or mutates its participant snapshots. Delayed catch-up uses the same IDs.
async fn inspect_live_market_with<F,Fut>(state:&WatcherState,until:u32,mut fetch:F)->Result<Vec<serde_json::Value>,String>
where F:FnMut(String,String,u32)->Fut,
      Fut:std::future::Future<Output=Result<blockchain::GlobalTransactionPage,String>> {
    if !state.global_cursor_initialized {return Ok(Vec::new());}
    let account=format!("{}::{}",blockchain::DAPP_ID,blockchain::DAPP_ID);
    let mut cursor=state.account_cursors.get(&account).unwrap_or(&state.global_cursor).clone();
    let mut seen=HashSet::new();let mut transactions=Vec::new();
    for _ in 0..3 {
        let page=fetch(account.clone(),cursor.clone(),until).await?;
        if page.has_next_page && page.transactions.is_empty(){return Err("WATCHER_CURSOR_READ".into());}
        for tx in page.transactions {
            if tx.cursor==cursor || !seen.insert(tx.cursor.clone())
                || !tx.account_id.eq_ignore_ascii_case(blockchain::DAPP_ID)
                || tx.transaction["account_addr"]!=account {return Err("WATCHER_ACCOUNT_SCOPE_UNKNOWN".into());}
            if tx.transaction["status_name"]=="Finalized" {transactions.push(tx.transaction);}
            cursor=tx.cursor;
        }
        if !page.has_next_page {break;}
    }
    Ok(transactions)
}

async fn inspect_scoped_cursors_with<F,Fut,D>(active:&HashSet<String>,state:&mut WatcherState,until:u32,mut fetch:F,mut decode:D)->Result<CursorChanges,String>
where F:FnMut(String,String,u32)->Fut,
      Fut:std::future::Future<Output=Result<blockchain::GlobalTransactionPage,String>>,
      D:FnMut(&str,&serde_json::Value)->Result<Option<blockchain::TxRecord>,String> {
    let mut targets:Vec<String>=active.iter().cloned().collect();
    let market=format!("{}::{}",blockchain::DAPP_ID,blockchain::DAPP_ID);
    targets.push(market.clone());targets.sort();targets.dedup();
    let mut next=state.account_cursors.clone();
    next.retain(|a,_|targets.contains(a));
    let mut changes=CursorChanges::default();
    for account in targets {
        let mut cursor=next.get(&account).cloned().unwrap_or_else(||state.global_cursor.clone());
        let mut seen=HashSet::new();
        for _ in 0..3 {
            let page=fetch(account.clone(),cursor.clone(),until).await.map_err(|error| {
                eprintln!("[watcher] account page account={} reason={}",account,error);error
            })?;
            changes.pages+=1;
            if page.has_next_page && page.transactions.is_empty(){return Err("WATCHER_CURSOR_READ".into());}
            for tx in page.transactions {
                if tx.cursor==cursor || !seen.insert(tx.cursor.clone()) || !tx.account_id.eq_ignore_ascii_case(&blockchain::extract_account_id(&account))
                    || tx.transaction["account_addr"]!=format!("{}::{}",blockchain::DAPP_ID,tx.account_id) {return Err("WATCHER_ACCOUNT_SCOPE_UNKNOWN".into());}
                if account==market {changes.market_marker=Some(tx.id);changes.market_transactions.push(tx.transaction);}
                else {
                    if let Some(credit)=decode(&account,&tx.transaction).map_err(|error| {
                        eprintln!("[watcher] incoming proof account={} transaction={} reason={}",account,tx.id,error);
                        error
                    })? {
                        if credit.is_incoming && is_actual_incoming_credit(&credit){changes.credits.push(incoming_transfer_event(&account,&credit));}
                    }
                    changes.wallets.insert(account.clone());
                }
                changes.scanned_transactions+=1;cursor=tx.cursor;
            }
            if !page.has_next_page {cursor=blockchain::chain_cursor::finalized_before(until);break;}
            changes.has_backlog=true;
        }
        next.insert(account,cursor);
    }
    // Commit only after every page was validated. The outer durable journal
    // still advances these positions only after the complete dispatch is saved.
    if let Some(min)=next.values().min(){state.global_cursor=min.clone();}
    state.account_cursors=next;
    Ok(changes)
}

fn event_signature(event: &market::EventWatchSnapshot) -> String {
    format!(
        "{}:{}:{}:{}:{}:{}",
        event.status_code,
        event.winner,
        event.invite_accepted,
        event.is_published,
        event.creator_publication_approved,
        event.opponent_publication_approved,
    )
}

fn read_participants<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<HashMap<String, Vec<(u8, bool)>>, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Positions {
        Old((u8, bool)),
        New(Vec<(u8, bool)>),
    }
    let old = HashMap::<String, Positions>::deserialize(d)?;
    Ok(old
        .into_iter()
        .map(|(owner, v)| {
            (
                owner,
                match v {
                    Positions::Old(p) => vec![p],
                    Positions::New(p) => p,
                },
            )
        })
        .collect())
}
fn group_positions(positions: Vec<market::EventWatchPosition>) -> HashMap<String, Vec<(u8, bool)>> {
    let mut grouped: HashMap<String, Vec<(u8, bool)>> = HashMap::new();
    for p in positions {
        grouped
            .entry(p.owner)
            .or_default()
            .push((p.outcome_index, p.claimed));
    }
    grouped
}
fn winning_wallets(participants: &HashMap<String, Vec<(u8, bool)>>, winner: u8) -> Vec<String> {
    participants
        .iter()
        .filter(|(_, p)| {
            p.iter()
                .any(|(outcome, claimed)| *outcome == winner && !claimed)
        })
        .map(|(wallet, _)| wallet.clone())
        .collect()
}

fn event_audience(
    event: &market::EventWatchSnapshot,
    participants: &HashMap<String, Vec<(u8, bool)>>,
) -> HashSet<String> {
    let mut addresses: HashSet<String> = participants.keys().cloned().collect();
    if !event.creator.is_empty() {
        addresses.insert(event.creator.clone());
    }
    if event.is_private && !event.opponent.is_empty() {
        addresses.insert(event.opponent.clone());
    }
    addresses
}

fn payment_event(
    wallet_address: String,
    preference_key: &str,
    title_ru: &str,
    title_en: &str,
    body_ru: String,
    body_en: String,
    event_id: u64,
    notification_id: String,
) -> PushEvent {
    PushEvent {
        wallet_address,
        preference_key: preference_key.to_string(),
        title_ru: title_ru.to_string(),
        title_en: title_en.to_string(),
        body_ru,
        body_en,
        channel_id: "acki_market".to_string(),
        data: event_payload("market-event", event_id, notification_id),
    }
}

/// Общая часть watcher. Каждое активное событие читается один раз после
/// изменения PM5 и затем адресно рассылается создателю и владельцам позиций.
/// Это заменяет прежний N×M обход: «каждый кошелёк × все его события».
async fn inspect_market_events(
    state: &mut WatcherState,
    marker: &str,
) -> Result<Vec<PushEvent>, String> {
    if state.market_initialized && state.market_marker == marker {
        return Ok(Vec::new());
    }
    state.market_marker = marker.to_string();

    let total = market::get_total_events()
        .await
        .map_err(|error| format!("total events: {}", error))?;
    let initial = !state.market_initialized;
    let known_last = state.last_seen_event_id;
    let mut events = Vec::new();

    // При первом запуске строим компактный индекс только активных событий.
    // Никаких старых push не отправляем.
    if initial {
        for event_id in 1..=total {
            let snapshot = market::get_event_watch_snapshot(event_id)
                .await
                .map_err(|error| format!("event {} snapshot: {}", event_id, error))?;
            if snapshot.status_code == 5 || snapshot.status_code == 6 {
                continue;
            }
            let participants = group_positions(
                market::get_event_watch_positions(event_id)
                    .await
                    .map_err(|error| format!("event {} positions: {}", event_id, error))?,
            );
            state.watched_events.insert(
                event_id,
                WatchedEventState {
                    signature: event_signature(&snapshot),
                    creator: snapshot.creator,
                    opponent: snapshot.opponent,
                    is_private: snapshot.is_private,
                    creator_publication_approved: snapshot.creator_publication_approved,
                    opponent_publication_approved: snapshot.opponent_publication_approved,
                    participants,
                },
            );
        }
        state.last_seen_event_id = total;
        state.market_initialized = true;
        return Ok(events);
    }

    // Новое событие — единственный случай, когда перебираем новые ID. Старые
    // завершённые события больше никогда не читаются watcher'ом.
    if total > known_last {
        for event_id in known_last.saturating_add(1)..=total {
            let snapshot = market::get_event_watch_snapshot(event_id)
                .await
                .map_err(|error| format!("event {} snapshot: {}", event_id, error))?;
            let title = market::get_event_watch_title(event_id)
                .await
                .unwrap_or_else(|_| format!("Событие #{}", event_id));
            if snapshot.is_private && !snapshot.is_published {
                if !snapshot.opponent.is_empty() {
                    events.push(payment_event(
                        snapshot.opponent.clone(),
                        "privateBet",
                        "🎲 Новое частное пари",
                        "🎲 New private bet",
                        format!("Появилось приглашение в «{}»", title),
                        format!("You received an invitation to “{}”", title),
                        event_id,
                        format!("private-bet-{}", event_id),
                    ));
                }
            } else {
                for wallet in state.wallets.keys() {
                    events.push(payment_event(
                        wallet.clone(),
                        "newEvent",
                        "🆕 Новое событие",
                        "🆕 New event",
                        format!("Появилось новое событие: «{}»", title),
                        format!("A new event is available: “{}”", title),
                        event_id,
                        format!("new-event-{}", event_id),
                    ));
                }
            }
            if snapshot.status_code != 5 && snapshot.status_code != 6 {
                let participants = group_positions(
                    market::get_event_watch_positions(event_id)
                        .await
                        .map_err(|error| format!("event {} positions: {}", event_id, error))?,
                );
                state.watched_events.insert(
                    event_id,
                    WatchedEventState {
                        signature: event_signature(&snapshot),
                        creator: snapshot.creator,
                        opponent: snapshot.opponent,
                        is_private: snapshot.is_private,
                        creator_publication_approved: snapshot.creator_publication_approved,
                        opponent_publication_approved: snapshot.opponent_publication_approved,
                        participants,
                    },
                );
            }
        }
        state.last_seen_event_id = total;
    }

    let watched_ids: Vec<u64> = state.watched_events.keys().copied().collect();
    for event_id in watched_ids {
        let snapshot = market::get_event_watch_snapshot(event_id)
            .await
            .map_err(|error| format!("event {} snapshot: {}", event_id, error))?;
        let participants: HashMap<String, Vec<(u8, bool)>> = group_positions(
            market::get_event_watch_positions(event_id)
                .await
                .map_err(|error| format!("event {} positions: {}", event_id, error))?,
        );
        let Some(previous) = state.watched_events.get(&event_id).cloned() else {
            continue;
        };
        let signature = event_signature(&snapshot);
        let audience = event_audience(&snapshot, &participants);

        if snapshot.is_private && !snapshot.is_published {
            if !previous.creator_publication_approved
                && snapshot.creator_publication_approved
                && !snapshot.opponent.is_empty()
            {
                let title = market::get_event_watch_title(event_id)
                    .await
                    .unwrap_or_else(|_| format!("Событие #{}", event_id));
                events.push(payment_event(
                    snapshot.opponent.clone(),
                    "privateBetPublicRequest",
                    "🌐 Хотят сделать пари публичным",
                    "🌐 Public bet requested",
                    format!("Собеседник предложил сделать «{}» публичным пари", title),
                    format!("Your opponent proposed making “{}” a public bet", title),
                    event_id,
                    format!("pub-request-{}-creator", event_id),
                ));
            }
            if !previous.opponent_publication_approved
                && snapshot.opponent_publication_approved
                && !snapshot.creator.is_empty()
            {
                let title = market::get_event_watch_title(event_id)
                    .await
                    .unwrap_or_else(|_| format!("Событие #{}", event_id));
                events.push(payment_event(
                    snapshot.creator.clone(),
                    "privateBetPublicRequest",
                    "🌐 Хотят сделать пари публичным",
                    "🌐 Public bet requested",
                    format!("Собеседник предложил сделать «{}» публичным пари", title),
                    format!("Your opponent proposed making “{}” a public bet", title),
                    event_id,
                    format!("pub-request-{}-opponent", event_id),
                ));
            }
        }

        if previous.signature != signature {
            let title = market::get_event_watch_title(event_id)
                .await
                .unwrap_or_else(|_| format!("Событие #{}", event_id));
            if snapshot.status_code == 4 {
                for wallet in &audience {
                    events.push(payment_event(
                        wallet.clone(),
                        "myDispute",
                        "⚖️ Спор по вашему событию",
                        "⚖️ Event dispute",
                        format!("«{}» перешло в спор", title),
                        format!("“{}” entered a dispute", title),
                        event_id,
                        format!("dispute-{}-{}", event_id, signature),
                    ));
                }
            } else if snapshot.status_code == 6 {
                for wallet in &audience {
                    events.push(payment_event(
                        wallet.clone(),
                        "eventResult",
                        "↩️ Рефанд по событию",
                        "↩️ Event refund",
                        format!("«{}» отменено. Ставки возвращаются.", title),
                        format!("“{}” was cancelled; bets are being returned.", title),
                        event_id,
                        format!("refund-{}-{}", event_id, signature),
                    ));
                }
            } else if snapshot.status_code == 5 {
                for wallet in &audience {
                    events.push(payment_event(
                        wallet.clone(),
                        "eventResult",
                        "🏁 Результат события",
                        "🏁 Event result",
                        format!("«{}» завершено. Проверьте исход и выплаты.", title),
                        format!("“{}” is complete. Check the result and payouts.", title),
                        event_id,
                        format!("result-{}-{}", event_id, signature),
                    ));
                }
                for wallet in winning_wallets(&participants, snapshot.winner) {
                    {
                        events.push(payment_event(
                            wallet.clone(),
                            "winnings",
                            "🎉 Доступен выигрыш",
                            "🎉 Winnings available",
                            format!("По событию «{}» можно получить выигрыш.", title),
                            format!("You can claim winnings for “{}”.", title),
                            event_id,
                            format!("winnings-{}-{}", event_id, signature),
                        ));
                    }
                }
            }
        }

        if snapshot.status_code == 5 || snapshot.status_code == 6 {
            state.watched_events.remove(&event_id);
        } else if let Some(current) = state.watched_events.get_mut(&event_id) {
            current.signature = signature;
            current.creator = snapshot.creator;
            current.opponent = snapshot.opponent;
            current.is_private = snapshot.is_private;
            current.creator_publication_approved = snapshot.creator_publication_approved;
            current.opponent_publication_approved = snapshot.opponent_publication_approved;
            current.participants = participants;
        }
    }
    Ok(events)
}

#[derive(Debug, PartialEq)]
enum ReminderDecision {
    Reject,
    Wait,
    Done,
    Notify,
}
fn creator_deadline_decision(
    target: &str,
    creator: &str,
    deadline: u32,
    status: u8,
    now: u32,
) -> ReminderDecision {
    let owner = market_notifications::wallet(creator);
    let target = market_notifications::wallet(target);
    if owner.is_err() || target.is_err() || owner.ok() != target.ok() || deadline == 0 {
        return ReminderDecision::Reject;
    }
    if now < deadline || status == 7 {
        return ReminderDecision::Wait;
    }
    if status != 1 {
        ReminderDecision::Done
    } else {
        ReminderDecision::Notify
    }
}

async fn inspect_creator_deadline_reminders(
    reminders: Vec<CreatorReminder>,
    state: &mut WatcherState,
) -> Vec<PushEvent> {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as u32;
    let mut events = Vec::new();
    for reminder in reminders {
        let key = format!(
            "{}:{}",
            reminder.wallet_address.to_ascii_lowercase(),
            reminder.event_id
        );
        if state.creator_deadline_notified.contains(&key)
            || state
                .creator_verified_deadlines
                .get(&reminder.event_id)
                .is_some_and(|deadline| now < *deadline)
        {
            continue;
        }
        let event = match market::get_event(reminder.event_id).await {
            Ok(event) => event,
            Err(error) => {
                eprintln!(
                    "[watcher] creator reminder event {}: {}",
                    reminder.event_id, error
                );
                continue;
            }
        };
        // Только владелец реально созданного события. Если клиент прислал
        // старый/ошибочный ID, push не отправляется и запись можно исправить
        // следующей регистрацией при создании события.
        let decision = creator_deadline_decision(
            &reminder.wallet_address,
            &event.creator,
            event.deadline,
            event.status_code,
            now,
        );
        if decision == ReminderDecision::Reject {
            state.creator_deadline_notified.insert(key);
            continue;
        }
        state
            .creator_verified_deadlines
            .insert(reminder.event_id, event.deadline);
        if decision == ReminderDecision::Wait {
            continue;
        }
        if decision == ReminderDecision::Done {
            state.creator_deadline_notified.insert(key);
            continue;
        }
        let title = if event.title.is_empty() {
            format!("Событие #{}", event.id)
        } else {
            event.title
        };
        events.push(PushEvent {
            wallet_address: reminder.wallet_address,
            preference_key: "creatorDeadline".to_string(),
            title_ru: "⏰ Дедлайн события".to_string(),
            title_en: "⏰ Event deadline".to_string(),
            body_ru: format!("У «{}» прошёл дедлайн. Откройте событие и проверьте его статус и доступные действия.", title),
            body_en: format!("The deadline for “{}” has passed. Open the event to check its status and available actions.", title),
            channel_id: "acki_market".to_string(),
            data: event_payload("market-event", reminder.event_id, format!("creator-deadline-{}", reminder.event_id)),
        });
    }
    events
}

fn creator_reminder_candidates(
    mut registered: Vec<CreatorReminder>,
    active: &HashSet<String>,
    state: &WatcherState,
) -> Vec<CreatorReminder> {
    // A lost creation reply or app shutdown must not lose the creator's
    // reminder. These events were already read from the contract; the actual
    // creator, deadline and stage are checked again before notification.
    registered.extend(state.watched_events.iter().filter_map(|(&event_id, event)| {
        if event.is_private { return None; }
        Some(CreatorReminder { wallet_address: event.creator.clone(), event_id })
    }));
    let active: HashSet<String> = active.iter().filter_map(|a| market_notifications::wallet(a).ok()).collect();
    let mut seen = HashSet::new();
    let mut reminders: Vec<CreatorReminder> = registered.into_iter().filter_map(|mut reminder| {
        let wallet = market_notifications::wallet(&reminder.wallet_address).ok()?;
        if reminder.event_id == 0 || !active.contains(&wallet) || !seen.insert((wallet.clone(), reminder.event_id)) { return None; }
        reminder.wallet_address = wallet;
        Some(reminder)
    }).collect();
    reminders.sort_by(|a,b| a.event_id.cmp(&b.event_id).then_with(|| a.wallet_address.cmp(&b.wallet_address)));
    reminders
}

async fn inspect_new_public_events(
    wallets: &HashSet<String>,
    state: &mut WatcherState,
) -> Vec<PushEvent> {
    let total = match market::get_total_events().await {
        Ok(total) => total,
        Err(error) => {
            eprintln!("[watcher] total events: {}", error);
            return Vec::new();
        }
    };
    if state.last_seen_event_id == 0 {
        state.last_seen_event_id = total;
        return Vec::new();
    }
    if total <= state.last_seen_event_id {
        return Vec::new();
    }
    let first_new = state.last_seen_event_id.saturating_add(1);
    state.last_seen_event_id = total;
    let mut events = Vec::new();
    for event_id in first_new..=total {
        let title = match market::get_public_event_title(event_id).await {
            Ok(Some(title)) => title,
            Ok(None) => continue,
            Err(error) => {
                eprintln!("[watcher] new event {}: {}", event_id, error);
                continue;
            }
        };
        for wallet in wallets {
            events.push(PushEvent {
                wallet_address: wallet.clone(),
                preference_key: "newEvent".to_string(),
                title_ru: "🆕 Новое событие".to_string(),
                title_en: "🆕 New event".to_string(),
                body_ru: format!("Появилось новое событие: «{}»", title),
                body_en: format!("A new event is available: “{}”", title),
                channel_id: "acki_market".to_string(),
                data: event_payload("market-event", event_id, format!("new-event-{}", event_id)),
            });
        }
    }
    events
}

async fn inspect_new_secondary_listings(
    wallets: &HashSet<String>,
    state: &mut WatcherState,
) -> Vec<PushEvent> {
    let active_ids: HashSet<u64> = match market::get_active_listing_ids().await {
        Ok(ids) => ids.into_iter().collect(),
        Err(error) => {
            eprintln!("[watcher] active listings: {}", error);
            return Vec::new();
        }
    };

    // Первый запуск либо миграция старого файла состояния: только сохраняем
    // текущие данные, ничего не рассылаем. Отдельный флаг важен: пустой
    // снимок — это нормальное состояние, после него первый новый листинг уже
    // должен дать уведомление.
    if !state.secondary_listings_initialized {
        state.active_listing_ids = active_ids;
        state.secondary_listings_initialized = true;
        return Vec::new();
    }

    let new_ids: Vec<u64> = active_ids
        .difference(&state.active_listing_ids)
        .copied()
        .collect();
    state.active_listing_ids = active_ids;

    let mut events = Vec::new();
    for bet_id in new_ids {
        let listing = match market::get_listing(bet_id).await {
            Ok(listing) if listing.active => listing,
            Ok(_) => continue,
            Err(error) => {
                eprintln!("[watcher] listing {}: {}", bet_id, error);
                continue;
            }
        };
        let title = if listing.event_title.is_empty() {
            format!("Позиция по событию #{}", listing.event_id)
        } else {
            listing.event_title
        };
        for wallet in wallets {
            events.push(PushEvent {
                wallet_address: wallet.clone(),
                preference_key: "newSecondaryListing".to_string(),
                title_ru: "🛒 Новый листинг на вторичке".to_string(),
                title_en: "🛒 New secondary listing".to_string(),
                body_ru: format!("Появилась позиция на продажу: «{}»", title),
                body_en: format!("A position is now for sale: “{}”", title),
                channel_id: "acki_market".to_string(),
                data: serde_json::json!({
                    "type": "new-secondary-listing",
                    "targetScreen": "market-main",
                    "eventId": listing.event_id.to_string(),
                    "listingId": bet_id.to_string(),
                    "notificationId": format!("new-secondary-listing-{}", bet_id),
                }),
            });
        }
    }
    events
}

async fn prepare_cycle(
    client: &reqwest::Client,
    secret: &str,
    state: &mut WatcherState,
) -> Result<Vec<PushEvent>, String> {
    let wallets = registered_wallets(client, secret).await?;
    let active: HashSet<String> = wallets
        .into_iter()
        .filter(|wallet| !wallet.trim().is_empty())
        .collect();
    state.wallets.retain(|wallet, _| active.contains(wallet));

    state.poll_number = state.poll_number.saturating_add(1);
    let mut events = Vec::new();
    for wallet in &active {
        state.wallets.entry(wallet.clone()).or_default();
    }
    let live_until=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)
        .map_err(|_|"WATCHER_CLOCK")?.as_secs().saturating_add(1).min(u64::from(u32::MAX)) as u32;
    match inspect_live_credits_with(&active,state,live_until,
        |account,cursor,end|async move{blockchain::chain_cursor::get_scoped_transactions_after(&account,&cursor,end).await},
        blockchain::wallet_history::verified_incoming_transaction).await {
        Ok(credits)=>events.extend(credits),
        Err(error)=>eprintln!("[watcher] live credits deferred: {}",error),
    }
    let mut safe_state = state.clone();
    let safe = prepare_safe_notifications(&active, &mut safe_state);
    let live = async {
        let transactions = inspect_live_market_with(state, live_until, |account, cursor, end| async move {
            blockchain::chain_cursor::get_scoped_transactions_after(&account, &cursor, end).await
        }).await?;
        market_notifications::process(&mut state.clone(), &active, &transactions).await
    };
    let (safe, live) = tokio::join!(safe, live);
    match safe {
        Ok(notifications) => {
            *state = safe_state;
            events.extend(notifications);
        }
        Err(error) => {
            // Confirmed market notices can be sent even if a different account
            // failed. Keep all completeness cursors at their previous positions.
            if !live.as_ref().is_ok_and(|notices| !notices.is_empty()) {
                return Err(error);
            }
            eprintln!("[watcher] safe cursor deferred: {}", error);
        }
    }
    match live {
        Ok(notifications) => events.extend(notifications),
        Err(error)=>eprintln!("[watcher] live market deferred: {}",error),
    }
    // ListingCreated facts are emitted even when bought/cancelled before the
    // next poll. The old active-list snapshot cannot reconstruct those steps.
    let registered = match creator_reminders(client, secret).await {
        Ok(reminders) => reminders,
        Err(error) => { eprintln!("[watcher] creator reminders: {}", error); Vec::new() },
    };
    let reminders = creator_reminder_candidates(registered, &active, state);
    events.extend(inspect_creator_deadline_reminders(reminders, state).await);
    let mut identities=HashSet::new();
    events.retain(|e|identities.insert((e.wallet_address.clone(),e.data["notificationId"].as_str().unwrap_or_default().to_owned())));
    Ok(events)
}

async fn prepare_safe_notifications(
    active: &HashSet<String>,
    state: &mut WatcherState,
) -> Result<Vec<PushEvent>, String> {
    let changes = inspect_global_cursor(active, state).await?;
    let mut events = changes.credits;
    if !state.market_initialized {
        let marker =
            blockchain::get_account_activity_marker(blockchain::DAPP_ID, blockchain::DAPP_ID)
                .await?;
        events.extend(inspect_market_events(state, &marker).await?);
    }
    events.extend(market_notifications::process(state, active, &changes.market_transactions).await?);
    if let Some(marker) = changes.market_marker.as_deref() {
        state.market_marker = marker.into();
    }
    if changes.scanned_transactions > 0 || changes.has_backlog {
        eprintln!(
            "[watcher] cursor pages={} scanned={} wallets={} market={} backlog={}",
            changes.pages,
            changes.scanned_transactions,
            changes.wallets.len(),
            changes.market_marker.is_some(),
            changes.has_backlog
        );
    }
    Ok(events)
}

#[tokio::main(flavor = "current_thread")]
async fn main() {
    // Operator preflight validates the real preserved journal without any
    // network request, notification delivery or mutation of its original file.
    let args: Vec<String> = std::env::args().collect();
    if args.len() > 1 {
        if args.len()!=3 || !matches!(args[1].as_str(),"--check-state"|"--check-cycle") {eprintln!("Use --check-state FILE or --check-cycle FILE");std::process::exit(2);}
        let journal=match load_state(&args[2]) {Ok(j)=>j,Err(e)=>{eprintln!("{e}: original state preserved");std::process::exit(1);}};
        if args[1]=="--check-state" {println!("WATCHER_STATE_OK version=2 wallets={} pending={}",journal.state.wallets.len(),journal.pending.is_some());return;}
        let result=async {
            let secret=read_secret()?;
            let client=reqwest::Client::builder().timeout(Duration::from_secs(25)).build().map_err(|_|"HTTP_CLIENT")?;
            let mut next=journal.state.clone();
            let events=prepare_cycle(&client,&secret,&mut next).await?;
            println!("WATCHER_CYCLE_OK wallets={} account_cursors={} events={} no_dispatch=true no_state_write=true",next.wallets.len(),next.account_cursors.len(),events.len());
            Ok::<(),String>(())
        }.await;
        if let Err(e)=result {eprintln!("{e}");std::process::exit(1);}return;
    }
    let secret = match read_secret() {
        Ok(secret) => secret,
        Err(error) => {
            eprintln!("[watcher] {}", error);
            std::process::exit(1);
        }
    };
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            eprintln!("[watcher] http client: {}", error);
            std::process::exit(1);
        }
    };
    let path = state_path();
    if let Err(error) = validate_mode() {
        eprintln!("[watcher] {}", error);
        std::process::exit(1);
    }
    let mut journal = match load_state(&path) {
        Ok(v) => v,
        Err(error) => {
            eprintln!("[watcher] {}: original state preserved", error);
            std::process::exit(1);
        }
    };

    loop {
        // Интервал отсчитывается от начала цикла. При 12 кошельках короткие
        // проверки сами занимают несколько секунд; не добавляем к ним ещё
        // полные пять и не превращаем «каждые 5 секунд» в 10–40 секунд.
        let cycle_started = Instant::now();
        // Persist the immutable notification queue before sending anything.
        // Each acknowledged batch is removed durably; the global cursor becomes
        // committed only when the entire prepared cycle is acknowledged.
        let cycle = async {
            if journal.pending.is_none() {
                let mut next = journal.state.clone();
                let events = prepare_cycle(&client, &secret, &mut next).await?;
                let candidate = prepared(journal.state.clone(), next, events);
                persist_candidate(&path, &mut journal, candidate)?;
            }
            if let Some(pending) = &journal.pending {
                let count = pending_batch_len(&pending.events)?;
                let events = pending.events.iter().take(count).cloned().collect();
                let response = dispatch_events(&client, &secret, events).await?;
                let candidate = acknowledged_batch(&journal, &response)?;
                persist_candidate(&path, &mut journal, candidate)?;
            }
            Ok::<_, String>(())
        }
        .await;
        if let Err(error) = cycle {
            eprintln!("[watcher] poll: {}", error);
        }
        let remaining = Duration::from_secs(POLL_SECONDS).saturating_sub(cycle_started.elapsed());
        if !remaining.is_zero() {
            tokio::time::sleep(remaining).await;
        }
    }
}


#[path = "chain_push_market.rs"]
mod market_notifications;

#[cfg(test)]
#[path="../financial_archive.rs"]
mod financial_archive;
