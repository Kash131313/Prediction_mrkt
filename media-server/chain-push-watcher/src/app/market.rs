#[path = "exchange_user.rs"]
pub mod exchange_user;
// market.rs — Спринт 3: маркет предсказаний (чтение + запись)
//
// Этап А: run_get_method — локальный запуск getter-функций PM контракта
// Этап Б: createEvent — создание события через PN.execute → PM
// Этап В: placeBet — ставка через PN.execute → PM
// Этап Г: resolveEvent, claimWinnings — результаты и выплаты

#[path = "market_notification_facts.rs"]
pub(crate) mod notification_facts;
#[path = "market_payment_history.rs"]
pub(crate) mod payment_history;
#[path = "market_receipt.rs"]
mod creation_receipt;
#[path = "market_recovery.rs"]
mod recovery;
#[path = "market_operations.rs"]
mod creation_operations;
#[path = "market_claims.rs"]
mod claims;
#[path = "market_index_cache.rs"]
mod index_cache;
#[path = "market_getter_abi.rs"]
mod getter_abi;
#[path = "market_personal_history.rs"]
mod personal_history;
#[path = "market_catalog.rs"]
mod catalog;
#[path = "market_admin_read.rs"]
mod admin_read;
pub use catalog::{EventPage, PersonalPage};
#[path = "market_trade_read.rs"]
mod trade_read;
#[path = "secondary_history.rs"]
pub mod secondary_history;
pub use trade_read::PositionPage;
static PERSONAL_INDEX_CACHE: index_cache::SnapshotCache<catalog::PersonalIndex> = index_cache::SnapshotCache::new();
static ACTIVE_INDEX_CACHE: index_cache::SnapshotCache<Vec<u64>> = index_cache::SnapshotCache::new();
#[path = "market_ownership.rs"]
mod ownership;
#[path = "market_bet.rs"]
mod betting;
#[path = "market_creation_cost.rs"]
mod creation_cost;
pub use creation_cost::CreationQuote;
#[path = "market_participation.rs"]
mod participation;
#[path = "market_funds.rs"]
mod funds;
#[path = "market_admin_withdraw.rs"]
mod admin_withdraw;
pub use admin_withdraw::{WithdrawQuote,WithdrawExecution,WithdrawState};
pub async fn get_admin_withdraw_quote(source:&str,token:&str,amount:&str,dest:&str)->Result<WithdrawQuote,String>{admin_withdraw::quote(source,token,amount,dest).await}
pub async fn admin_withdraw(journal:&MarketJournal,key:&str,quote:&WithdrawQuote)->Result<WithdrawExecution,String>{admin_withdraw::execute(journal,key,quote).await}
pub async fn recheck_admin_withdraw(journal:&MarketJournal)->Result<WithdrawState,String>{admin_withdraw::recheck(journal).await}
#[path = "market_admin_ban.rs"]
mod admin_ban;
pub use admin_ban::{BanRequest,BanQuote,BanState,BanExecution};
pub async fn get_admin_ban_quote(request:&BanRequest)->Result<BanQuote,String>{admin_ban::quote(request).await}
pub async fn execute_admin_ban(journal:&MarketJournal,key:&str,reviewed:&BanQuote)->Result<BanExecution,String>{admin_ban::execute(journal,key,reviewed).await}
pub async fn recheck_admin_ban(journal:&MarketJournal)->Result<BanState,String>{admin_ban::recheck(journal).await}
#[path = "market_admin_config.rs"]
mod admin_config;
pub use admin_config::{AdminConfigQuote,AdminConfigState,ConfigOutcome,ConfigExecution,LegacyConfigInput};
#[path = "market_admin_resolution.rs"]
mod admin_resolution;
pub use admin_resolution::AdminResolutionQuote;
pub use participation::{InvitationQuote, DisputeQuote};
pub use claims::ClaimQuote;
#[path = "market_settlement.rs"]
mod settlement;
#[path = "market_private_result.rs"]
mod private_result;
#[path = "market_invitation_rejection.rs"]
mod invitation_rejection;
pub use invitation_rejection::InvitationRejectionQuote;
#[path = "market_publication.rs"]
mod publication;
pub use publication::PublicationQuote;
#[path = "market_listing.rs"]
mod listing;
pub use listing::ListingQuote;
pub use settlement::SettlementState;
pub use creation_operations::{MarketJournal, MarketOperation, BetRequest, DisputeRequest, PurchaseRequest, ClaimRequest, SettlementRequest, FinalizationRequest, TimeoutRequest, ResolutionRequest, CancellationRequest, PrivateResultRequest, InvitationRejectionRequest, PublicationRequest, ListingRequest, ListingAction, AdminRequest, Outcome as MarketOutcome};

use num_traits::ToPrimitive;
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tvm_abi::{Contract, Function, Token, TokenValue, Uint as AbiUint};
use tvm_block::{
    Account, Deserializable, ExternalInboundMessageHeader, Message, MsgAddressInt, OutAction,
    OutActions, Serializable,
};
use tvm_types::{read_single_root_boc, SliceData};
use tvm_vm::executor::gas::gas_state::Gas;
use tvm_vm::executor::Engine;
use tvm_vm::stack::integer::IntegerData;
use tvm_vm::stack::{savelist::SaveList, Stack, StackItem};
use tvm_vm::SmartContractInfo;

use crate::blockchain::{
    b64_decode, now_millis, DAPP_CONFIG_ABI_JSON, DAPP_CONFIG_ADDRESS,
    DAPP_ID, MULTISIG_ADDRESS, PM_ABI_DECODE_JSON, PM_ABI_JSON, PM_ADDRESS,
    PN_ABI_JSON,
};


// 31.07.2026, Шаг 3 мультитокена: ID токенов ровно как в контракте
// (NACKL_ID/SHELL_ID/USDC_ID, PredictionMarketV5.sol:24-26) — используются
// как ключ карты `cc` при отправке денег через PN.execute.
pub(crate) const TOKEN_NACKL: u32 = 1;
pub(crate) const TOKEN_SHELL: u32 = 2;
pub(crate) const TOKEN_USDC: u32 = 3;

/// Знаков после запятой у токена — NACKL/SHELL как у "нативных" ECC-токенов
/// сети (9), USDC — как обычный доллар-стейблкоин (6). Тот же принцип, что
/// используется также для точного ввода административного вывода —
/// здесь версия по числовому ID токена (1/2/3), а не по строке.
pub(crate) fn token_decimals(token_id: u32) -> u32 {
    match token_id {
        TOKEN_USDC => 6,
        _ => 9, // TOKEN_NACKL, TOKEN_SHELL и любой нераспознанный по умолчанию
    }
}

/// Токен-осведомлённая версия fmt_nano (blockchain.rs) — та жёстко считает
/// 9 знаков для любого токена (верно для NACKL/SHELL/VMSHELL, но у USDC 6).
/// Без этой версии суммы пулов/залогов USDC-событий отображались бы в 1000
/// раз меньше настоящих.
fn fmt_nano_token(nano: u128, token_id: u32) -> String {
    let decimals = token_decimals(token_id) as usize;
    let scale = 10u128.pow(decimals as u32);
    let fraction = format!("{:0width$}", nano % scale, width = decimals);
    let fraction = fraction.trim_end_matches('0');
    if fraction.is_empty() { (nano / scale).to_string() }
    else { format!("{}.{fraction}", nano / scale) }
}

fn token_id_str(token_id: u32) -> Result<&'static str, String> {
    match token_id {
        TOKEN_NACKL => Ok("1"),
        TOKEN_SHELL => Ok("2"),
        TOKEN_USDC => Ok("3"),
        other => Err(format!("Неизвестный токен ставки: {}", other)),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FeeQuote {
    pub vmshell_nano: String,
    pub shell_fee_nano: String,
    pub nackl_fee_nano: String,
}

// ── Структуры данных событий ─────────────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventData {
    pub id: u64,
    pub creator: String,
    pub opponent: String,
    pub title: String,
    pub category: String,
    pub sources: String,
    // Неизменяемое правило определения результата. Поле уже есть в PM5,
    // раньше приложение ошибочно всегда отправляло в него пустую строку.
    pub conditions: String,
    pub created_at: u32,
    pub outcome_count: u8,
    pub betting_deadline: u32, // после этого новые первичные ставки закрыты
    pub deadline: u32,         // дедлайн события; до него вторичка продолжает работать
    pub status_code: u8,
    pub fee_percent: u8,
    pub platform_percent: u8,
    pub total_pool: String, // в нано NACKL
    pub private_pool: String,
    pub public_pool: String,
    pub creator_deposit: String,
    pub required_public_deposit: String,
    pub participant_count: u32,
    pub winner: u8, // 255 = не объявлен
    pub resolved: bool,
    pub cancelled: bool,
    pub disputed: bool,
    pub is_private: bool,
    pub invite_accepted: bool,
    pub is_published: bool,
    pub creator_outcome: u8,
    pub opponent_outcome: u8,
    pub pending_winner: u8,
    pub result_proposer: String,
    pub creator_publication_approved: bool,
    pub opponent_publication_approved: bool,
    pub cooling_end: u32, // Unix timestamp: конец фазы охлаждения (0 если не начата)
    // Ещё две вехи из getEventTiming — нужны экрану события, чтобы показывать
    // таймер не только до дедлайна, но и в каждой последующей фазе:
    pub resolve_by: u32, // до какого времени создатель обязан объявить результат
    pub dispute_expires_at: u32, // до какого времени админ должен решить открытый спор (0 если спора нет)
    pub outcomes: Vec<String>,   // названия исходов
    pub pools: Vec<String>,      // пулы исходов в нано
    // 18.07.2026: снимок лимитов ставки НА МОМЕНТ СОЗДАНИЯ события (eventConfigs[eventId],
    // как и fee_percent/creator_deposit выше) — не текущий живой конфиг. Раньше экран
    // ставки вообще их не читал, минимум был жёстко зашит "1 NACKL" (см. market-event.js).
    pub min_bet: String, // нано в валюте события (bet_token)
    pub max_bet: String, // нано в валюте события, 0 = без лимита
    // 31.07.2026, Шаг 3 мультитокена: токен события (1=NACKL/2=SHELL/3=USDC).
    // У событий, созданных до этого апгрейда, контракт сам возвращает 1
    // (см. _eventTokenOf в PredictionMarketV5.sol) — отдельно на фронте
    // ничего дополнительно подставлять не нужно.
    pub bet_token: u32,
}

/// Точное число уникальных владельцев позиций в событии и в каждом исходе.
/// Рассчитывается только для открытой карточки события: не добавляем тяжёлую
/// работу в загрузку общей ленты, где таких событий может быть много.
#[derive(Debug, Clone, Serialize)]
pub struct EventParticipantCounts {
    pub total: u32,
    pub outcomes: Vec<u32>,
}

/// Короткий снимок события для серверного watcher. Он читает только один
/// getter `getEventMeta`: без текста, пулов и настроек, которые для принятия
/// решения об уведомлении не нужны.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventWatchSnapshot {
    pub id: u64,
    pub creator: String,
    pub opponent: String,
    pub status_code: u8,
    pub winner: u8,
    pub is_private: bool,
    pub invite_accepted: bool,
    pub is_published: bool,
    pub creator_publication_approved: bool,
    pub opponent_publication_approved: bool,
}

/// Минимальные публичные сведения о владельце позиции. Нужны watcher один раз
/// на событие, чтобы разослать изменение создателю и реальным участникам, а
/// не сканировать заново каждую историю кошелька.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventWatchPosition {
    pub owner: String,
    pub outcome_index: u8,
    pub claimed: bool,
}

pub(crate) struct EventWatchContext {
    pub snapshot: EventWatchSnapshot,
    pub positions: Vec<EventWatchPosition>,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PrivateBetDraft {
    pub title: String,
    pub outcomes: Vec<String>,
    pub sources: String,
    pub conditions: String,
    pub betting_deadline: u32,
    pub deadline: u32,
    // Комиссия создателя в приватных пари контрактом никогда не выплачивается
    // (платится только из publicPool в _settlePublicFees — у приватного пари
    // его нет, см. createEvent: для isPrivate заполняется только privatePool).
    // Поле сохранено ради единого формата payload с публичным createEvent.
    pub wants_fee: bool,
    pub creator_outcome: u8,
    pub opponent_address: String,
    pub deposit_nackl_nano: u128,
    // 31.07.2026, Шаг 3 мультитокена: валюта пари (1=NACKL/2=SHELL/3=USDC).
    // deposit_nackl_nano несмотря на название — сумма в нано ИМЕННО этой
    // валюты (сбор платформы + ставка создателя), имя поля не переименовано
    // ради минимального дифа в остальных местах, где оно уже используется.
    pub bet_token: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InvitationPage {
    pub ids: Vec<u64>,
    pub total: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SecondaryConfig {
    pub enabled: bool,
    pub listing_fee_nano: String,
    pub sale_percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PositionData {
    pub bet_id: u64,
    pub event_id: u64,
    pub event_title: String,
    pub event_status_code: u8,
    pub event_deadline: u32,
    pub owner: String,
    pub outcome_index: u8,
    pub outcome_label: String,
    pub pool_kind: u8,
    pub claimed: bool,
    pub listed: bool,
    pub amount_nano: String,
    pub ask_price_nano: String,
    // Данные события — нужны фронту, чтобы понять, кто НЕ может купить эту
    // позицию на вторичке (контракт запрещает покупку создателю публичного
    // события и обоим участникам приватного — buyBet, code 353).
    pub event_creator: String,
    pub event_opponent: String,
    pub event_is_private: bool,
    // 31.07.2026, Шаг 3 мультитокена: токен события (см. EventData.bet_token).
    pub bet_token: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListingData {
    pub bet_id: u64,
    pub event_id: u64,
    pub event_title: String,
    pub event_status_code: u8,
    pub event_deadline: u32,
    pub seller: String,
    pub price_nano: String,
    pub active: bool,
    pub created_at: u32,
    pub outcome_index: u8,
    pub outcome_label: String,
    pub amount_nano: String,
    pub listing_fee_nano: String,
    pub sale_percent: u8,
    // Данные события — фронт по ним скрывает кнопку «Купить» тем, кому
    // контракт всё равно откажет (создатель публичного события, оба
    // участника приватного — buyBet, code 353).
    pub event_creator: String,
    pub event_opponent: String,
    pub event_is_private: bool,
    // 31.07.2026, Шаг 3 мультитокена: токен события (см. EventData.bet_token).
    pub bet_token: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListingPage {
    pub listings: Vec<ListingData>,
    pub total: u64,
    pub index_revision: String,
    pub next_offset: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminContractAddresses {
    pub pm_address: String,
    pub multisig_address: String,
    pub dapp_config_address: String,
    pub dapp_id: String,
    pub exchange_address: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdminResolvePayload {
    pub event_id: u64,
    pub refund_all: bool,
    pub return_deposit: bool,
    pub confiscate_deposit: bool,
    pub publication_fault: u8,
    pub skip_rating_penalty: bool,
    pub rating_penalty: u32,
    pub pay_winners: bool,
    pub winner: u8,
    pub temp_ban_days: u32,
    pub emit_warning: bool,
    pub permanent_ban: bool,
    pub freeze_payouts: bool,
    pub comment: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketConfigEntry {
    pub key: u32,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServiceFeeConfigView {
    pub key: u32,
    pub mode: u8,
    pub value_nano: String,
}

static ACCOUNT_BOC_CACHE: OnceLock<Mutex<HashMap<String, (Instant, Vec<u8>)>>> = OnceLock::new();
const ACCOUNT_BOC_CACHE_TTL: Duration = Duration::from_secs(3);

fn account_from_boc_bytes(boc: &[u8]) -> Result<Account, String> {
    let cell = read_single_root_boc(boc).map_err(|e| format!("parse BOC: {}", e))?;

    Account::construct_from_cell(cell).map_err(|e| format!("Account from cell: {}", e))
}

// ── Получить BOC аккаунта из GraphQL ────────────────────────────────────────

async fn fetch_account_boc(address: &str) -> Result<Account, String> {
    fetch_account_boc_mode(address, true).await
}

async fn fetch_account_boc_mode(address: &str, use_cache: bool) -> Result<Account, String> {
    let account_id = crate::blockchain::extract_account_id(address);
    let cache = ACCOUNT_BOC_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Some((saved_at, boc)) = cache.lock().unwrap().get(&account_id).cloned() {
        if use_cache && saved_at.elapsed() <= ACCOUNT_BOC_CACHE_TTL {
            return account_from_boc_bytes(&boc);
        }
    }

    // Some official BK endpoints reject scalar fields combined with BOC.
    // Account already contains balance/status; request only its binary state.
    let query = format!(
        r#"{{ blockchain {{ account(account_id:"{account_id}", dapp_id:"{dapp_id}") {{ info {{ boc }} }} }} }}"#,
        dapp_id = DAPP_ID,
    );
    let mut last_error = None;
    for endpoint in [crate::blockchain::MAINNET_URL, crate::blockchain::MAINNET_FALLBACK_URL] {
        let parsed = match crate::blockchain::graphql_query(endpoint, &query).await {
            Ok(response) => account_boc_from_response(&response, &account_id),
            Err(error) => Err(error),
        };
        match parsed {
            Ok((account, boc)) => {
                // Never cache invalid state or a different account's response.
                cache.lock().unwrap().insert(account_id, (Instant::now(), boc));
                return Ok(account);
            }
            Err(error) => last_error = Some(error),
        }
    }
    Err(last_error.unwrap_or_else(|| "Не удалось прочитать состояние контракта".into()))
}

fn account_boc_from_response(response: &serde_json::Value, account_id: &str) -> Result<(Account, Vec<u8>), String> {
    let info = &response["data"]["blockchain"]["account"]["info"];
    if info.is_null() { return Err("Аккаунт не найден в блокчейне".into()); }
    let encoded = info["boc"].as_str().ok_or("Аккаунт не активен (нет BOC)")?;
    let bytes = b64_decode(encoded)?;
    let account = account_from_boc_bytes(&bytes)?;
    if !account.get_addr().is_some_and(|address| address.to_string().eq_ignore_ascii_case(&format!("0:{account_id}"))) {
        return Err("Узел вернул состояние другого контракта".into());
    }
    Ok((account, bytes))
}

/// Хеш кода, реально стоящего на кошельке пользователя в блокчейне СЕЙЧАС.
/// Сравнивается с `blockchain::pn_upgrade_code_hash()` (код обновления, вшитый в это
/// приложение) — если они не совпадают, кошельку доступно обновление кода.
pub(crate) async fn get_pn_onchain_code_hash(pn_address: &str) -> Result<String, String> {
    let account = fetch_account_boc(pn_address).await?;
    let code = account.get_code().ok_or("Контракт не имеет кода")?;
    Ok(hex::encode(code.repr_hash().as_slice()))
}

// ── ABI-вызов getter-функции PM контракта (правильный подход) ───────────────
//
// PM-контракт компилирован sold — НЕ поддерживает raw get-methods (runget).
// Все getter-функции вызываются через ABI внешнее сообщение, как tvm-cli run --abi.
//
// Алгоритм (из tvm_client/src/tvm/call_tvm.rs):
//   Stack: [balance, 0, msg_cell, msg_body_slice, -1]
//   После execute() → читаем c5 (OutActions) → декодируем первый SendMsg

/// Параметры сети Acki Nacki для регистра c7 локального TVM.
///
/// Нужны контрактам, которые считают комиссию сами: и PM5, и PrivateNoteV3
/// внутри своих `estimate*Gas` вызывают `tvm.rawConfigParam(25)` (цены
/// пересылки) и падают на `require(cfgOpt.hasValue())`, если параметра нет.
/// Раньше мини-TVM приложения собирал c7 только из данных самого контракта,
/// поэтому ЛЮБАЯ оценка газа в приложении молча падала и подменялась
/// запасным значением (см. §12.5-12.6 плана и «~0.005 VMSHELL» на экране
/// перевода — оно не менялось ни от числа получателей, ни от типа операции).
///
/// Значения — те же, что зашиты в самом SDK (`tvm_client/src/net/acki_config.rs`,
/// параметр p25): SDK тоже не запрашивает их у сети, а держит статически,
/// поэтому здесь не нужен ни сетевой запрос, ни кеш.
fn network_config_params_cell() -> Option<tvm_types::Cell> {
    use tvm_block::{ConfigParamEnum, ConfigParams, MsgForwardPrices};
    use tvm_types::HashmapType;

    let mut params = ConfigParams::new();
    let ok = params
        .set_config(ConfigParamEnum::ConfigParam25(MsgForwardPrices {
            lump_price: 1_000_000,
            bit_price: 65_536_000,
            cell_price: 6_553_600_000,
            ihr_price_factor: 98_304,
            first_frac: 21_845,
            next_frac: 21_845,
        }))
        .is_ok();
    if !ok {
        return None;
    }
    // c7 ждёт сам HashmapE конфигов (rawConfigParam ищет ключ в нём),
    // а не обёртку ConfigParams целиком.
    params.config_params.data().cloned()
}

/// Обобщённый ABI getter — запускает TVM локально и декодирует ответ.
/// abi_json — для encode_input; decode_abi_json — для decode_output (обычно version "2.1"
/// из-за бага check_layout в tvm_abi >= 2.2, который использует max_bit_size вместо реального).
pub(crate) async fn run_abi_getter_generic(
    address: &str,
    abi_json: &str,
    decode_abi_json: &str,
    function_name: &str,
    input_tokens: &[Token],
) -> Result<Vec<Token>, String> {
    // 1. Загружаем аккаунт
    let account = fetch_account_boc(address).await?;
    run_abi_getter_on_account(&account, address, abi_json, decode_abi_json, function_name, input_tokens)
}

// Run every getter of a claim quote on the same immutable chain snapshot.
pub(crate) fn run_abi_getter_on_account(account: &Account, address: &str, abi_json: &str, decode_abi_json: &str,
    function_name: &str, input_tokens: &[Token]) -> Result<Vec<Token>, String> {
    let code = account.get_code().ok_or("Контракт не имеет кода")?;
    // Compatibility is keyed to known bytecode, not a guessed version or a
    // missing response: the old PM5 has an empty fallback for unknown methods.
    if function_name == "getUserPositionsPage" && hex::encode(code.repr_hash().as_slice()) == personal_history::LEGACY_CODE_HASH {
        return Err(personal_history::BATCH_UNSUPPORTED.into());
    }
    let data = account.get_data().ok_or("Контракт не имеет данных")?;
    let addr = account.get_addr().ok_or("Контракт не имеет адреса")?;
    let balance = account.balance().ok_or("Контракт не имеет баланса")?;
    let balance_int = balance.grams.as_u128();

    // 2. Загружаем ABI: abi_json для encode_input, decode_abi_json для decode_output
    let contract = getter_abi::input(abi_json)?;
    let function = contract
        .function(function_name)
        .map_err(|e| format!("func '{}': {}", function_name, e))?;

    let decode_contract = getter_abi::output(decode_abi_json)?;
    let decode_function = decode_contract
        .function(function_name)
        .map_err(|e| format!("decode func '{}': {}", function_name, e))?;

    // 3. Кодируем вызов как внешнее ABI сообщение (без подписи — для getter не нужна)
    let body_builder = function
        .encode_input(
            &Default::default(), // пустые header params
            input_tokens,
            false, // external message
            None,  // нет ключа подписи
            None,  // нет dst для кодирования
        )
        .map_err(|e| format!("encode_input '{}': {}", function_name, e))?;

    let body_cell = body_builder
        .into_cell()
        .map_err(|e| format!("body_cell: {}", e))?;

    // 4. Создаём внешнее inbound сообщение
    let dst_legacy = crate::blockchain::to_legacy_address(address);
    let dst: MsgAddressInt = dst_legacy
        .parse()
        .map_err(|e| format!("parse addr: {}", e))?;
    let mut msg = Message::with_ext_in_header(ExternalInboundMessageHeader {
        dst: dst.clone(),
        ..Default::default()
    });
    msg.set_body(SliceData::load_cell(body_cell).map_err(|e| format!("body_slice: {}", e))?);

    let msg_cell = msg
        .serialize()
        .map_err(|e| format!("msg_serialize: {}", e))?;
    let msg_body = msg.body().unwrap_or_default();

    // 5. Настраиваем регистры TVM
    let addr_slice =
        SliceData::load_cell(addr.serialize().map_err(|e| format!("addr_ser: {}", e))?)
            .map_err(|e| format!("addr_slice: {}", e))?;

    let mut sci = SmartContractInfo::with_myself(addr_slice);
    sci.unix_time = (now_millis() / 1000) as u32;
    sci.balance = balance.clone();
    sci.capabilities = 0x572e;
    // Параметры сети для tvm.rawConfigParam(...) внутри контракта.
    // Без них любой геттер, считающий комиссию (estimateBatchTransferGas,
    // estimateExecuteGas, estimate*Gas у PM5 — все они читают параметр 25,
    // цены пересылки), падал с require(cfgOpt.hasValue()), и приложение
    // показывало запасное «~0.005 VMSHELL» вместо реальной оценки.
    sci.config_params = network_config_params_cell();

    let mut ctrls = SaveList::new();
    ctrls
        .put(4, &mut StackItem::Cell(data))
        .map_err(|e| format!("c4: {}", e))?;
    ctrls
        .put(7, &mut sci.into_temp_data_item())
        .map_err(|e| format!("c7: {}", e))?;

    // Стек для внешнего сообщения (порядок из call_tvm_msg в tvm_client):
    //   [баланс_контракта, 0, msg_cell, msg_body_slice, -1]
    let mut stack = Stack::new();
    stack
        .push(StackItem::integer(IntegerData::from_u128(balance_int)))
        .push(StackItem::integer(IntegerData::zero()))
        .push(StackItem::Cell(msg_cell))
        .push(StackItem::Slice(msg_body))
        .push(StackItem::integer(IntegerData::from_i64(-1))); // external selector = -1

    let gas = Gas::new(1_000_000_000, 0, 1_000_000_000, 10);
    let code_slice = SliceData::load_cell(code).map_err(|e| format!("code_slice: {}", e))?;

    let mut engine =
        Engine::with_capabilities(0x572e).setup(code_slice, Some(ctrls), Some(stack), Some(gas));

    let exit_code = engine
        .execute()
        .map_err(|e| {
            let code = tvm_vm::error::tvm_exception_or_custom_code(&e);
            format!("TVM '{}': exit code {}: {}", function_name, code, e)
        })?;
    // The SDK may return a nonzero exit code as Ok(code), not only Err(...).
    // Do not decode outgoing actions from a failed getter execution.
    if exit_code != 0 && exit_code != 1 {
        return Err(format!("TVM '{}': exit code {}", function_name, exit_code));
    }

    // 6. Читаем c5 (output actions) и находим первый SendMsg
    let actions_cell = engine
        .get_actions()
        .as_cell()
        .map_err(|e| format!("get_actions '{}': {}", function_name, e))?
        .clone();

    let mut actions_slice =
        SliceData::load_cell(actions_cell).map_err(|e| format!("actions_slice: {}", e))?;
    let mut actions = OutActions::default();
    actions
        .read_from(&mut actions_slice)
        .map_err(|e| format!("read_actions '{}': {}", function_name, e))?;

    let out_msg = actions
        .into_iter()
        .find_map(|a| match a {
            OutAction::SendMsg { out_msg, .. } => Some(out_msg),
            _ => None,
        })
        .ok_or_else(|| format!("нет исходящего сообщения от '{}'", function_name))?;

    // 7. Декодируем ответ через ABI
    //
    // Outgoing message от контракта — internal (IntMsgInfo), поэтому is_internal=true.
    // Это важно: SDK (tvm_client) тоже использует message.is_internal() → true
    // при декодировании ответов от run_tvm.
    let out_body = out_msg
        .body()
        .ok_or_else(|| format!("нет тела ответа от '{}'", function_name))?;

    decode_function
        .decode_output(out_body, true, true)
        .map_err(|e| format!("decode_output '{}': {}", function_name, e))
}

/// Обёртка для PM контракта (использует PM ABI и PM decode ABI).
async fn run_abi_getter(
    address: &str,
    function_name: &str,
    input_tokens: &[Token],
) -> Result<Vec<Token>, String> {
    run_abi_getter_generic(
        address,
        PM_ABI_JSON,
        PM_ABI_DECODE_JSON,
        function_name,
        input_tokens,
    )
    .await
}

/// Реальный SHELL-кредит DappConfig (сколько ещё VMSHELL можно выдать через
/// gosh.mintshell, прежде чем запас закончится) — 07.08.2026, для админки.
/// Это ОТДЕЛЬНОЕ число от currency-map баланса самого аккаунта DappConfig
/// (тот почти всегда 0 — обычным переводом туда никто ничего не шлёт, кредит
/// живёт во внутренних данных контракта, читается только через getDetails()).
pub(crate) async fn get_dapp_config_reserve_shell_nano() -> Result<u128, String> {
    let tokens = run_abi_getter_generic(
        DAPP_CONFIG_ADDRESS,
        DAPP_CONFIG_ABI_JSON,
        DAPP_CONFIG_ABI_JSON,
        "getDetails",
        &[],
    )
    .await?;

    let data_tok = tokens
        .iter()
        .find(|t| t.name == "data")
        .ok_or("getDetails: нет поля 'data' в ответе")?;
    let TokenValue::Tuple(ref fields) = data_tok.value else {
        return Err(format!(
            "getDetails: 'data' не tuple, а {:?}",
            data_tok.value
        ));
    };
    let balance_tok = fields
        .iter()
        .find(|t| t.name == "available_balance")
        .ok_or("getDetails: нет поля 'available_balance' внутри data")?;
    match &balance_tok.value {
        TokenValue::Int(i) => i
            .number
            .to_i128()
            .map(|v| v.max(0) as u128)
            .ok_or_else(|| "available_balance: переполнение i128".to_string()),
        other => Err(format!("available_balance: неожиданный тип {:?}", other)),
    }
}

// ── Вспомогательные функции чтения токенов ──────────────────────────────────

fn tok_u64(tokens: &[Token], name: &str) -> Result<u64, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u64()
                .ok_or_else(|| format!("переполнение u64 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u128(tokens: &[Token], name: &str) -> Result<u128, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u128()
                .ok_or_else(|| format!("переполнение u128 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u32(tokens: &[Token], name: &str) -> Result<u32, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u32()
                .ok_or_else(|| format!("переполнение u32 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_u8(tokens: &[Token], name: &str) -> Result<u8, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u8()
                .ok_or_else(|| format!("переполнение u8 для '{}'", name)),
            _ => Err(format!("ожидался Uint для '{}'", name)),
        })
}

fn tok_bool(tokens: &[Token], name: &str) -> Result<bool, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Bool(b) => Ok(*b),
            _ => Err(format!("ожидался Bool для '{}'", name)),
        })
}

fn tok_string(tokens: &[Token], name: &str) -> Result<String, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::String(s) => Ok(s.clone()),
            _ => Err(format!("ожидалась String для '{}'", name)),
        })
}

fn tok_address(tokens: &[Token], name: &str) -> Result<String, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))
        .and_then(|t| match &t.value {
            TokenValue::Address(addr) => Ok(format!("{}", addr)),
            _ => Err(format!("ожидался Address для '{}'", name)),
        })
}

fn is_zero_address(address: &str) -> bool {
    let value = address.trim();
    value == "0"
        || value == "0:0"
        || value.ends_with(":0000000000000000000000000000000000000000000000000000000000000000")
}

fn tok_array_u64(tokens: &[Token], name: &str) -> Result<Vec<u64>, String> {
    let token = tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("токен '{}' не найден", name))?;
    match &token.value {
        TokenValue::Array(_, items) => items
            .iter()
            .map(|item| match item {
                TokenValue::Uint(n) => n
                    .number
                    .to_u64()
                    .ok_or_else(|| "переполнение uint64 в массиве".to_string()),
                other => Err(format!("ожидался Uint в массиве, получен {:?}", other)),
            })
            .collect(),
        other => Err(format!(
            "ожидался Array для '{}', получен {:?}",
            name, other
        )),
    }
}

fn parse_pm_address() -> Result<tvm_block::MsgAddress, String> {
    match PM_ADDRESS
        .parse::<MsgAddressInt>()
        .map_err(|e| format!("parse PM address: {}", e))?
    {
        MsgAddressInt::AddrStd(s) => Ok(tvm_block::MsgAddress::AddrStd(s)),
        MsgAddressInt::AddrVar(v) => Ok(tvm_block::MsgAddress::AddrVar(v)),
    }
}

pub(crate) async fn get_config_value(key: u32) -> Result<u128, String> {
    if key == 64 {
        eprintln!("DIAG get_config_value(64) starting");
    }
    let result = run_abi_getter(
        PM_ADDRESS,
        "getConfig",
        &[Token::new(
            "key",
            TokenValue::Uint(AbiUint::new(key as u128, 32)),
        )],
    )
    .await;
    if key == 64 {
        match &result {
            Ok(t) => eprintln!("DIAG get_config_value(64) ok, tokens={:?}", t),
            Err(e) => eprintln!("DIAG get_config_value(64) FAILED: {}", e),
        }
    }
    let tokens = result?;
    Ok(tok_u128(&tokens, "value0").unwrap_or(0))
}

pub async fn get_admin_contract_addresses() -> Result<AdminContractAddresses, String> {
    Ok(AdminContractAddresses {
        pm_address: crate::blockchain::to_sdk3_address(PM_ADDRESS),
        multisig_address: crate::blockchain::to_sdk3_address(MULTISIG_ADDRESS),
        dapp_config_address: crate::blockchain::to_sdk3_address(DAPP_CONFIG_ADDRESS),
        dapp_id: DAPP_ID.to_string(),
        exchange_address: crate::blockchain::to_sdk3_address(
            crate::exchange::exchange_vault_address(),
        ),
    })
}

pub async fn get_market_config_values(keys: &[u32]) -> Result<Vec<MarketConfigEntry>, String> {
    let mut items = Vec::with_capacity(keys.len());
    for key in keys {
        items.push(MarketConfigEntry {
            key: *key,
            value: get_config_value(*key).await?.to_string(),
        });
    }
    Ok(items)
}

pub async fn get_market_service_fee_config(key: u32) -> Result<ServiceFeeConfigView, String> {
    let tokens = run_abi_getter(
        PM_ADDRESS,
        "getServiceFeeConfig",
        &[Token::new(
            "key",
            TokenValue::Uint(AbiUint::new(key as u128, 32)),
        )],
    )
    .await?;

    Ok(ServiceFeeConfigView {
        key,
        mode: tok_u8(&tokens, "mode").unwrap_or(0),
        value_nano: tok_u128(&tokens, "value").unwrap_or(0).to_string(),
    })
}

pub fn encode_market_service_fee(mode: u8, value: u128) -> Result<String, String> {
    const SERVICE_FEE_SCALE: u128 = 1000;
    const SERVICE_FEE_MAX_FIXED: u128 = 1_000_000_000_000_000_000;

    let raw = match mode {
        0 => num_bigint::BigUint::from(0u8),
        1 => {
            if value > 100 * SERVICE_FEE_SCALE {
                return Err("Multiplier должен быть не больше 100000 (100x в milli)".into());
            }
            (num_bigint::BigUint::from(1u8) << 248) | num_bigint::BigUint::from(value)
        }
        2 => {
            if value > SERVICE_FEE_MAX_FIXED {
                return Err("Fixed fee слишком большой".into());
            }
            (num_bigint::BigUint::from(2u8) << 248) | num_bigint::BigUint::from(value)
        }
        other => return Err(format!("Неизвестный режим service fee: {}", other)),
    };
    Ok(raw.to_string())
}

pub async fn admin_set_market_config(journal:&MarketJournal,pm_seckey_hex:&str,key:u32,value:&str,reviewed:&AdminConfigQuote)->Result<ConfigExecution,String> {
    use ed25519_dalek::SigningKey;
    if journal.config_state().map_err(|_|"ADMIN_CONFIG_PREFLIGHT")?.blocked {return Err("ADMIN_CONFIG_PENDING".into());}
    let bytes: [u8;32]=hex::decode(pm_seckey_hex).map_err(|_|"ADMIN_CONFIG_OWNER")?.try_into().map_err(|_|"ADMIN_CONFIG_OWNER")?;
    let signer=hex::encode(SigningKey::from_bytes(&bytes).verifying_key().to_bytes());
    let current=admin_config::get_quote(key,value).await.map_err(|error|match error.as_str(){"ADMIN_CONFIG_INVALID"|"ADMIN_CONFIG_RELATION"=>error,_=>"ADMIN_CONFIG_PREFLIGHT".into()})?;
    admin_config::validate_review(&current,reviewed,&signer)?;
    let input=vec![Token::new("key",TokenValue::Uint(AbiUint::new(key as u128,32))),Token::new("value",TokenValue::Uint(AbiUint {number:admin_config::uint(value)?,size:256}))];
    let prepared=crate::blockchain::prepare_external_message(PM_ADDRESS,PM_ABI_JSON,"setConfig",&input,pm_seckey_hex,&signer,DAPP_ID).map_err(|_|"ADMIN_CONFIG_PREFLIGHT")?;
    let entry=admin_config::ConfigOperation {message_id:prepared.message_id.clone(),body_hash:prepared.body_hash.clone(),signer,
        key,old_value:current.old_value,new_value:current.new_value,expires_at:prepared.expires_at,created_at:now_millis(),outcome:ConfigOutcome::Pending};
    admin_config::record(journal,entry.clone(),crate::blockchain::send_prepared_message(&prepared),creation_receipt::wait_for_config(&entry)).await
}
pub async fn get_admin_config_quote(key:u32,value:&str)->Result<AdminConfigQuote,String>{admin_config::get_quote(key,value).await}
pub async fn recheck_admin_config_operations(journal:&MarketJournal)->Result<AdminConfigState,String>{
    let state=journal.config_state()?;
    for entry in state.entries.iter().filter(|e|e.outcome==ConfigOutcome::Pending){
        let outcome = match creation_receipt::recheck_config(entry).await {
            Some(outcome) => Some(outcome),
            None => recovery::config_not_executed(entry).await,
        };
        if let Some(outcome)=outcome {journal.finish_config(&entry.message_id,outcome)?;}
    }
    if let Some(legacy)=state.legacy.filter(|e|e.outcome==ConfigOutcome::Pending){
        if let Some(outcome)=creation_receipt::recheck_legacy_config(&legacy.request).await {journal.finish_legacy_config(&legacy.request,outcome)?;}
    }
    journal.config_state()
}

/// PM5 больше не проверяет и не берёт SHELL-компенсацию (`_settleServiceFee`
/// убран полностью — см. PM5.md §2.1: это и была причина бага "списалось, но
/// не создалось"). Раньше здесь запрашивался курс через `getServiceFeeConfig`/
/// `estimateMeasuredServiceFee` — этих функций в PM5 больше нет. Оставлена
/// как функция (не удалена совсем), чтобы не трогать полсотни мест, которые
/// её вызывают — все они и так корректно обработают 0.
pub(crate) async fn estimate_pm_service_fee(
    _service_fee_key: u32,
    _gas_units: u64,
    _payload: tvm_types::Cell,
) -> Result<u128, String> {
    Ok(0)
}

/// Точный расчёт value для PN.execute → PM.<действие> — вызывает именованный
/// геттер PM5 (estimateXxxGas), который учитывает возможное срабатывание
/// авто-расчёта выплат прямо в момент вызова (см. PM5.sol §"Именованные
/// геттеры..."). Раньше здесь использовалась общая оценка через
/// PN.estimateExecuteGas — она не знала о конкретном действии внутри PM
/// и могла как занизить, так и завысить нужную сумму.
///
/// head_tokens — токены геттера ПЕРЕД payload (обычно eventId, иногда ещё
/// и claimant); у некоторых геттеров (estimateRejectInvitationGas,
/// estimateEditListingGas, estimateCancelListingGas) их нет вовсе.
fn event_id_token(event_id: u64) -> Token {
    Token::new(
        "eventId",
        TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
    )
}

/// Создать ABI-токен типа address из строки "0:hex"
fn make_addr_token(name: &str, addr_str: &str) -> Result<Token, String> {
    let legacy = crate::blockchain::to_legacy_address(addr_str);
    let addr_int: MsgAddressInt = legacy
        .parse()
        .map_err(|e| format!("parse addr '{}': {}", addr_str, e))?;
    let msg_addr = match addr_int {
        MsgAddressInt::AddrStd(s) => tvm_block::MsgAddress::AddrStd(s),
        MsgAddressInt::AddrVar(v) => tvm_block::MsgAddress::AddrVar(v),
    };
    Ok(Token::new(name, TokenValue::Address(msg_addr)))
}

// ── Этап А: Чтение данных из PM ──────────────────────────────────────────────

/// Получить общее количество событий
pub async fn get_total_events() -> Result<u64, String> {
    let tokens = run_abi_getter(PM_ADDRESS, "getTotalEvents", &[]).await?;
    tok_u64(&tokens, "value0")
}

pub async fn get_event_watch_snapshot(event_id: u64) -> Result<EventWatchSnapshot, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        event_watch_snapshot_with(event_id, &mut |name, input| {
            run_abi_getter_on_account(
                &account,
                PM_ADDRESS,
                PM_ABI_JSON,
                PM_ABI_DECODE_JSON,
                name,
                input,
            )
        })
    })
    .await
    .map_err(|_| "WATCHER_EVENT_READ")?
}

pub(crate) async fn get_event_watch_contexts(
    event_ids: HashSet<u64>,
) -> Result<Vec<EventWatchContext>, String> {
    if event_ids.is_empty() {
        return Ok(Vec::new());
    }
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        let mut get = |name: &str, input: &[Token]| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        };
        event_ids.into_iter().map(|event_id| {
            let snapshot = event_watch_snapshot_with(event_id, &mut get)?;
            let positions = event_watch_positions_with(event_id, &mut get)?;
            let title = get("getEventText", &[event_id_token(event_id)])
                .and_then(|tokens| tok_string(&tokens, "title"))
                .unwrap_or_else(|_| format!("Событие #{}", event_id));
            Ok(EventWatchContext { snapshot, positions, title })
        }).collect()
    })
    .await
    .map_err(|_| "WATCHER_EVENT_READ")?
}
fn event_watch_snapshot_with<F>(event_id: u64, get: &mut F) -> Result<EventWatchSnapshot, String>
where
    F: FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
{
    let input = [Token::new(
        "eventId",
        TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
    )];
    let meta = get("getEventMeta", &input)?;
    let private = get("getPrivateBetMeta", &input)?;
    event_watch_snapshot(event_id, &meta, &private)
}

fn event_watch_snapshot(
    event_id: u64,
    meta: &[Token],
    private: &[Token],
) -> Result<EventWatchSnapshot, String> {
    let creator = tok_address(meta, "creator")?;
    if is_zero_address(&creator) {
        return Err("WATCHER_EVENT_CREATOR".into());
    }
    let opponent = tok_address(meta, "opponent")?;
    Ok(EventWatchSnapshot {
        id: event_id,
        creator: creator,
        opponent: if is_zero_address(&opponent) {
            String::new()
        } else {
            opponent
        },
        status_code: tok_u8(meta, "status")?,
        winner: tok_u8(meta, "winner")?,
        is_private: tok_bool(meta, "isPrivate")?,
        invite_accepted: tok_bool(meta, "inviteAccepted")?,
        is_published: tok_bool(meta, "isPublished")?,
        creator_publication_approved: tok_bool(private, "creatorPublicationApproved")?,
        opponent_publication_approved: tok_bool(private, "opponentPublicationApproved")?,
    })
}

pub async fn get_event_watch_positions(event_id: u64) -> Result<Vec<EventWatchPosition>, String> {
    let account = fetch_account_boc(PM_ADDRESS).await?;
    tokio::task::spawn_blocking(move || {
        event_watch_positions_with(event_id, &mut |name, input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })
    })
    .await
    .map_err(|_| "WATCHER_EVENT_READ")?
}

fn event_watch_positions_with(
    event_id: u64,
    get: &mut impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<Vec<EventWatchPosition>, String> {
    let count_tokens = get("getEventBetCount", &[event_id_token(event_id)])?;
    let count = tok_u64(&count_tokens, "value0")?;
    let mut positions = Vec::new();
    for index in 0..count {
        let id_tokens = get(
            "getEventBetIdAt",
            &[
                event_id_token(event_id),
                Token::new("index", TokenValue::Uint(AbiUint::new(index as u128, 32))),
            ],
        )?;
        let bet_id = tok_u64(&id_tokens, "value0")?;
        let position = get(
            "getPosition",
            &[Token::new(
                "betId",
                TokenValue::Uint(AbiUint::new(bet_id as u128, 64)),
            )],
        )?;
        positions.push(event_watch_position(event_id, &position)?);
    }
    Ok(positions)
}

fn event_watch_position(event_id: u64, position: &[Token]) -> Result<EventWatchPosition, String> {
    if tok_u64(position, "eventId")? != event_id {
        return Err("WATCHER_POSITION_EVENT".into());
    }
    let owner = tok_address(position, "owner")?;
    if is_zero_address(&owner) {
        return Err("WATCHER_POSITION_OWNER".into());
    }
    Ok(EventWatchPosition {
        owner,
        outcome_index: tok_u8(position, "outcome")?,
        claimed: tok_bool(position, "claimed")?,
    })
}
#[cfg(test)]
mod watcher_decode_tests {
    use super::*;
    fn address(name: &str, zero: bool) -> Token {
        Token::new(
            name,
            TokenValue::Address(
                format!("0:{}", if zero { "0".repeat(64) } else { "b".repeat(64) })
                    .parse()
                    .unwrap(),
            ),
        )
    }
    fn meta() -> Vec<Token> {
        let mut t = vec![
            address("creator", false),
            address("opponent", true),
            Token::new("status", TokenValue::Uint(AbiUint::new(5, 8))),
            Token::new("winner", TokenValue::Uint(AbiUint::new(1, 8))),
        ];
        for name in [
            "isPrivate",
            "inviteAccepted",
            "isPublished",
            "creatorPublicationApproved",
            "opponentPublicationApproved",
        ] {
            t.push(Token::new(name, TokenValue::Bool(false)));
        }
        t
    }
    #[test]
    fn incomplete_event_metadata_is_unknown_instead_of_a_default_active_event() {
        let all=meta();
        let private=all.iter().filter(|t|t.name.ends_with("PublicationApproved")).cloned().collect::<Vec<_>>();
        let t=all.iter().filter(|t|!t.name.ends_with("PublicationApproved")).cloned().collect::<Vec<_>>();
        let snapshot=event_watch_snapshot(7,&t,&private).unwrap();assert_eq!(snapshot.status_code,5);assert!(snapshot.opponent.is_empty());
        for n in 0..t.len() {let mut bad=t.clone();bad.remove(n);assert!(event_watch_snapshot(7,&bad,&private).is_err());}
        for n in 0..private.len() {let mut bad=private.clone();bad.remove(n);assert!(event_watch_snapshot(7,&t,&bad).is_err());}
        let mut bad=t;bad[0]=address("creator",true);assert!(event_watch_snapshot(7,&bad,&private).is_err());
    }
    #[test]
    fn watcher_reads_publication_flags_from_their_actual_abi_getter_on_one_account() {
        let abi=Contract::load(PM_ABI_JSON.as_bytes()).unwrap();
        let all=meta();let mut calls=Vec::new();
        let result=event_watch_snapshot_with(7,&mut |name,input| {
            calls.push(name.to_owned());assert_eq!(tok_u64(input,"eventId")?,7);
            let outputs=&abi.function(name).unwrap().outputs;
            let values=all.iter().filter(|t|outputs.iter().any(|p|p.name==t.name)).cloned().collect::<Vec<_>>();
            if name=="getPrivateBetMeta" {assert!(!values.is_empty());}
            Ok(values)
        }).unwrap();
        assert_eq!(calls,vec!["getEventMeta","getPrivateBetMeta"]);assert!(!result.creator_publication_approved);
        assert!(event_watch_snapshot_with(7,&mut |name,_|if name=="getPrivateBetMeta" {Err("unavailable".into())}else{Ok(all.clone())}).is_err());
    }
    #[test]
    fn a_wrong_or_incomplete_position_is_not_silently_omitted_or_assigned_to_the_wrong_outcome() {
        let t = vec![
            Token::new("eventId", TokenValue::Uint(AbiUint::new(7, 64))),
            address("owner", false),
            Token::new("outcome", TokenValue::Uint(AbiUint::new(1, 8))),
            Token::new("claimed", TokenValue::Bool(false)),
        ];
        assert_eq!(event_watch_position(7, &t).unwrap().outcome_index, 1);
        assert!(event_watch_position(8, &t).is_err());
        for n in 0..t.len() {
            let mut bad = t.clone();
            bad.remove(n);
            assert!(event_watch_position(7, &bad).is_err());
        }
        let mut bad = t;
        bad[1] = address("owner", true);
        assert!(event_watch_position(7, &bad).is_err());
    }
}

pub async fn get_event_watch_title(event_id: u64) -> Result<String, String> {
    let text = run_abi_getter(
        PM_ADDRESS,
        "getEventText",
        &[Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
    )
    .await?;
    Ok(tok_string(&text, "title").unwrap_or_else(|_| format!("Событие #{}", event_id)))
}

/// Короткое публичное имя для push-уведомления. В отличие от `get_event`,
/// не читает пулы, ставки и конфиги: один лёгкий запрос к цепочке.
pub async fn get_public_event_title(event_id: u64) -> Result<Option<String>, String> {
    let meta = run_abi_getter(
        PM_ADDRESS,
        "getEventMeta",
        &[Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
    )
    .await?;
    // Личное пари нельзя анонсировать посторонним. Публичным считается
    // обычное событие либо опубликованное обеими сторонами личное пари.
    let is_private = tok_bool(&meta, "isPrivate").unwrap_or(false);
    let is_published = tok_bool(&meta, "isPublished").unwrap_or(false);
    if is_private && !is_published {
        return Ok(None);
    }
    let text = run_abi_getter(
        PM_ADDRESS,
        "getEventText",
        &[Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
    )
    .await?;
    Ok(Some(tok_string(&text, "title").unwrap_or_default()))
}

/// Получить данные конкретного события по ID
pub async fn get_event(event_id: u64) -> Result<EventData, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || catalog::read_event(event_id, &mut |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Event read interrupted")?
}

fn event_token_from_getter(tokens: &[Token]) -> Result<u32, String> {
    let token = tok_u32(tokens, "value0")?;
    token_id_str(token)?;
    Ok(token)
}

/// Получить точное количество уникальных людей с позициями по исходам.
///
/// Нельзя выводить это число из суммы пула: один крупный платёж и несколько
/// маленьких платежей дают одинаковую долю денег, но разное число людей.
/// Контракт хранит ID всех позиций события, их исход и текущего владельца;
/// собираем уникальные адреса из этих уже существующих данных. Ничего в
/// блокчейне не записывается и контракт не обновляется.
pub async fn get_event_participant_counts(event_id: u64) -> Result<EventParticipantCounts, String> {
    let meta = run_abi_getter(
        PM_ADDRESS,
        "getEventMeta",
        &[Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
    )
    .await?;
    let outcome_count = tok_u8(&meta, "outcomeCount").unwrap_or(0) as usize;
    if outcome_count == 0 {
        return Ok(EventParticipantCounts {
            total: 0,
            outcomes: Vec::new(),
        });
    }

    let count_tokens = run_abi_getter(
        PM_ADDRESS,
        "getEventBetCount",
        &[Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
    )
    .await?;
    let bet_count = tok_u64(&count_tokens, "value0").unwrap_or(0);

    let mut all_owners = HashSet::new();
    let mut outcome_owners: Vec<HashSet<String>> =
        (0..outcome_count).map(|_| HashSet::new()).collect();

    for index in 0..bet_count {
        let id_tokens = run_abi_getter(
            PM_ADDRESS,
            "getEventBetIdAt",
            &[
                Token::new(
                    "eventId",
                    TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
                ),
                Token::new("index", TokenValue::Uint(AbiUint::new(index as u128, 32))),
            ],
        )
        .await?;
        let bet_id = tok_u64(&id_tokens, "value0")?;
        let position = run_abi_getter(
            PM_ADDRESS,
            "getPosition",
            &[Token::new(
                "betId",
                TokenValue::Uint(AbiUint::new(bet_id as u128, 64)),
            )],
        )
        .await?;

        // Защита от неожиданного ответа: чужая позиция не должна влиять на
        // счётчики даже при повреждённом/устаревшем ответе ноды.
        if tok_u64(&position, "eventId").ok() != Some(event_id) {
            continue;
        }
        let owner = crate::blockchain::extract_account_id(
            &tok_address(&position, "owner").unwrap_or_default(),
        );
        let outcome = tok_u8(&position, "outcome").unwrap_or(0) as usize;
        if owner.is_empty() || outcome == 0 || outcome > outcome_owners.len() {
            continue;
        }
        all_owners.insert(owner.clone());
        outcome_owners[outcome - 1].insert(owner);
    }

    Ok(EventParticipantCounts {
        total: all_owners.len().min(u32::MAX as usize) as u32,
        outcomes: outcome_owners
            .into_iter()
            .map(|owners| owners.len().min(u32::MAX as usize) as u32)
            .collect(),
    })
}

/// Получить мою ставку на событие (в нано валюты события)
pub async fn get_my_bet(
    event_id: u64,
    bettor_address: &str,
    outcome_index: u8,
) -> Result<String, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = bettor_address.to_owned();
    let (total, token) = tokio::task::spawn_blocking(move || {
        ownership::stake_from_snapshot(event_id, &wallet, outcome_index, |name, input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })
    }).await.map_err(|_| "Position ownership calculation interrupted")??;
    Ok(fmt_nano_token(total, token))
}

/// 31.07.2026, Шаг 3 мультитокена: ключ конфига со сдвигом на токен — ровно
/// та же схема, что _tokenConfigKey в PredictionMarketV5.sol (SHELL: +1000,
/// USDC: +2000, NACKL — базовый ключ без сдвига).
fn token_config_key(base_key: u32, token_id: u32) -> u32 {
    match token_id {
        TOKEN_SHELL => base_key + 1000,
        TOKEN_USDC => base_key + 2000,
        _ => base_key,
    }
}

/// Получить требуемый залог для создания события (зависит от рейтинга
/// создателя И от выбранного токена — у SHELL/USDC свои значения конфига).
/// Возвращает сумму в нано валюты bet_token как строку (для JS).
pub async fn get_deposit_required(pn_address: &str, bet_token: u32) -> Result<String, String> {
    Ok(get_creation_quote(pn_address, bet_token, false, false).await?.deposit_nano)
}

/// Authoritative terms for the current wallet; one uncached PM account per quote.
pub async fn get_creation_quote(wallet: &str, token: u32, private: bool, wants_fee: bool) -> Result<CreationQuote, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = wallet.to_owned();
    tokio::task::spawn_blocking(move || creation_cost::from_snapshot(&wallet, token, private, wants_fee, now_millis() / 1000,
        |name, input| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)))
        .await.map_err(|e| e.to_string())?
}

async fn check_creation_balance(wallet: &str, token: u32, amount: u128) -> Result<(), String> {
    let account = fetch_account_boc_mode(wallet, false).await?;
    funds::from_balance(account.balance(), Some(token), amount)
}

/// Получить постоянное имя кошелька по адресу PN.
pub async fn get_wallet_name(pn_address: &str) -> Result<String, String> {
    let tokens = run_abi_getter(PM_ADDRESS, "walletNamesByAddress", &[]).await?;
    let target = crate::blockchain::to_legacy_address(pn_address);
    let map_token = tokens
        .iter()
        .find(|t| t.name == "walletNamesByAddress")
        .ok_or_else(|| "Поле walletNamesByAddress не найдено".to_string())?;
    if let TokenValue::Map(_, _, ref map) = map_token.value {
        Ok(map
            .get(&target)
            .and_then(|value| match value {
                TokenValue::String(name) => Some(name.clone()),
                _ => None,
            })
            .unwrap_or_default())
    } else {
        Err("Неверный тип ответа (ожидался map для walletNamesByAddress)".to_string())
    }
}

/// Получить имена только для нужных адресов одним чтением реестра. Обычный
/// перевод остаётся переводом на адрес, но если у второго кошелька есть
/// зарегистрированное имя, приложение показывает его рядом с адресом.
/// Неизвестный адрес не является ошибкой и просто не попадает в ответ.
pub async fn get_wallet_names(pn_addresses: &[String]) -> Result<HashMap<String, String>, String> {
    let requested: HashSet<String> = pn_addresses
        .iter()
        .map(|address| crate::blockchain::to_legacy_address(address))
        .filter(|address| !address.is_empty())
        .collect();
    if requested.is_empty() {
        return Ok(HashMap::new());
    }

    let tokens = run_abi_getter(PM_ADDRESS, "walletNamesByAddress", &[]).await?;
    let map_token = tokens
        .iter()
        .find(|t| t.name == "walletNamesByAddress")
        .ok_or_else(|| "Поле walletNamesByAddress не найдено".to_string())?;
    let TokenValue::Map(_, _, ref map) = map_token.value else {
        return Err("Неверный тип ответа (ожидался map для walletNamesByAddress)".to_string());
    };

    let mut result = HashMap::new();
    for (address, value) in map {
        if requested.contains(address) {
            if let TokenValue::String(name) = value {
                if !name.trim().is_empty() {
                    result.insert(address.clone(), name.clone());
                }
            }
        }
    }
    Ok(result)
}

/// Найти адрес PN по постоянному имени кошелька.
pub async fn resolve_wallet_name(wallet_name: &str) -> Result<String, String> {
    let tokens = run_abi_getter(
        PM_ADDRESS,
        "getAddressByWalletName",
        &[Token::new(
            "walletName",
            TokenValue::String(wallet_name.to_string()),
        )],
    )
    .await?;
    let address = tok_address(&tokens, "value0")?;
    if is_zero_address(&address) {
        Err("WALLET_NAME_NOT_REGISTERED".into())
    } else {
        Ok(address)
    }
}

/// Одна запись реестра имён кошельков (адрес + постоянное имя).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WalletNameEntry {
    pub address: String,
    pub name: String,
}

/// Полный список всех зарегистрированных кошельков (адрес + имя) из карты
/// walletNamesByAddress. Один запрос отдаёт всю карту — перечисляем локально.
pub async fn get_all_wallet_names() -> Result<Vec<WalletNameEntry>, String> {
    let tokens = run_abi_getter(PM_ADDRESS, "walletNamesByAddress", &[]).await?;
    let map_token = tokens
        .iter()
        .find(|t| t.name == "walletNamesByAddress")
        .ok_or_else(|| "Поле walletNamesByAddress не найдено".to_string())?;
    if let TokenValue::Map(_, _, ref map) = map_token.value {
        let mut out = Vec::with_capacity(map.len());
        for (addr, value) in map.iter() {
            if let TokenValue::String(name) = value {
                out.push(WalletNameEntry {
                    address: addr.clone(),
                    name: name.clone(),
                });
            }
        }
        Ok(out)
    } else {
        Err("Неверный тип ответа (ожидался map для walletNamesByAddress)".to_string())
    }
}

/// Общая статистика платформы для экрана администратора
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlatformStats {
    pub total_events: u64, // всего создано событий
    pub pn_count: u64,     // creatorStats records, including administratively banned profiles
    pub wallet_count: u64, // registered wallet-name records
    pub disputed_count: u64, // all disputed events, not the newest page
}

/// Counts are read from one account; missing data must never become zero.
pub async fn get_platform_stats() -> Result<PlatformStats, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || admin_read::stats(|name,input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Platform statistics read interrupted")?
}

/// Статистика создателя событий (для рейтинговых значков)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatorStats {
    pub events_total: u32,
    pub events_resolved: u32,
    pub events_cancelled: u32,
    pub events_timed_out: u32,
    pub events_disputed: u32,
    pub reputation: u32,     // 0..1000 — основа для рейтинговых значков
    pub temp_ban_until: u32, // unix-время конца временного бана (0 = нет)
    pub permanent_ban: bool, // вечный бан
}

/// Получить статистику и репутацию создателя по адресу PN
pub async fn get_creator_stats(pn_address: &str) -> Result<CreatorStats, String> {
    let addr_token = make_addr_token("creator", pn_address)?;
    let tokens = run_abi_getter(PM_ADDRESS, "getCreatorStats", &[addr_token]).await?;
    Ok(CreatorStats {
        events_total: tok_u32(&tokens, "eventsTotal").unwrap_or(0),
        events_resolved: tok_u32(&tokens, "eventsResolved").unwrap_or(0),
        events_cancelled: tok_u32(&tokens, "eventsCancelled").unwrap_or(0),
        events_timed_out: tok_u32(&tokens, "eventsTimedOut").unwrap_or(0),
        events_disputed: tok_u32(&tokens, "eventsDisputed").unwrap_or(0),
        reputation: tok_u32(&tokens, "reputation").unwrap_or(0),
        temp_ban_until: tok_u32(&tokens, "tempBanUntil").unwrap_or(0),
        permanent_ban: tok_bool(&tokens, "permanentBan").unwrap_or(false),
    })
}

/// Статус бана пользователя маркета — единая точка для UI (баннер + защита разделов).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketBanStatus {
    pub banned: bool,        // активен ли бан прямо сейчас
    pub permanent: bool,     // вечный бан
    pub temp_ban_until: u32, // unix-время конца временного бана (0 = нет)
    pub reason: String,      // причина (может быть пустой)
    pub ban_policy_version: u8, // 1: exits allowed; 0: legacy/unknown code
}

const BAN_POLICY_ABI: &str = r#"{"version":"2.4","header":["pubkey","time","expire"],"functions":[{"name":"getMarketBanPolicyVersion","inputs":[],"outputs":[{"name":"policyVersion","type":"uint8"}]}]}"#;

fn read_ban_policy_version(account: &Account) -> u8 {
    // Older code has an empty fallback: a successful VM run without a decoded
    // response is not a capability. Only the exact supported value grants exits.
    run_abi_getter_on_account(account, PM_ADDRESS, BAN_POLICY_ABI, BAN_POLICY_ABI,
        "getMarketBanPolicyVersion", &[])
        .ok().and_then(|tokens| tok_u32(&tokens, "policyVersion").ok())
        .filter(|value| *value == 1).map(|_| 1).unwrap_or(0)
}

/// Прочитать статус бана по адресу PN: флаги из getCreatorStats + причину из
/// публичной карты marketBanReasons. `banned` учитывает истечение временного бана.
pub async fn get_market_ban_status(pn_address: &str) -> Result<MarketBanStatus, String> {
    let user=catalog::canonical_wallet(pn_address)?.to_lowercase();
    make_addr_token("creator",&user)?;
    let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
    tokio::task::spawn_blocking(move|| {
        let (previous,reason)=admin_ban::before(&user,&mut |name,input|run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input))?;
        let banned=previous.permanent || u64::from(previous.temp_ban_until)>now_millis()/1000;
        let ban_policy_version=read_ban_policy_version(&account);
        Ok(MarketBanStatus{banned,permanent:previous.permanent,temp_ban_until:previous.temp_ban_until,reason:if banned {reason}else{String::new()},ban_policy_version})
    }).await.map_err(|_|"ADMIN_BAN_READ")?
}

pub async fn get_secondary_config(event_id: u64) -> Result<SecondaryConfig, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || trade_read::read_config(event_id, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Secondary config read interrupted")?
}

/// Загрузить список событий (от newest к oldest)
/// count — сколько событий загрузить
pub async fn get_events_list(count: u64) -> Result<Vec<EventData>, String> {
    if count == 0 || count > 200 { return Err("Invalid event list size".into()); }
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        let mut get = |name: &str, input: &[Token]| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input);
        let total = tok_u64(&get("getTotalEvents", &[])?, "value0")?;
        let mut events = Vec::new();
        for id in (total.saturating_sub(count) + 1..=total).rev() {
            events.push(catalog::read_event(id, &mut get)?);
        }
        Ok(events)
    }).await.map_err(|_| "Event list read interrupted")?
}

pub async fn get_events_page(before_id: Option<u64>, limit: u8) -> Result<EventPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || catalog::public_page(before_id, limit, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Event page read interrupted")?
}

pub async fn get_admin_events_page(creator: Option<String>, before_id: Option<u64>, limit: u8) -> Result<EventPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        let mut get = |name: &str, input: &[Token]| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input);
        match creator {
            Some(wallet) => catalog::creator_page(&wallet,before_id,limit,get),
            None => catalog::snapshot_page(before_id,limit,catalog::PageScope::Admin,&mut get),
        }
    }).await.map_err(|_| "Administrative page read interrupted")?
}

pub async fn get_personal_page(wallet: &str, before_id: Option<u64>, limit: u8) -> Result<PersonalPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = catalog::canonical_wallet(wallet)?;
    tokio::task::spawn_blocking(move || {
        let key = index_cache::SnapshotKey::new(&account,&wallet)?;
        catalog::cached_personal_page(&wallet,before_id,limit,key,&PERSONAL_INDEX_CACHE,|name,input| {
            run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)
        })
    }).await.map_err(|_| "Personal page read interrupted")?
}

/// Exact remaining amount, deduplicated and restricted to the current owner.
pub async fn get_user_claimable_amount(event_id: u64, user_address: &str) -> Result<u128, String> {
    get_market_claim_quote(event_id, user_address).await?.total_amount.parse().map_err(|_| "Invalid claim amount".into())
}

pub async fn get_market_claim_quote(event_id: u64, wallet: &str) -> Result<ClaimQuote, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = wallet.to_owned();
    tokio::task::spawn_blocking(move || claims::quote_from_snapshot(event_id, &wallet, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Claim calculation interrupted")?
}

pub async fn get_user_positions(user_address: &str) -> Result<Vec<PositionData>, String> {
    collect_user_positions(user_address, true).await
}

pub async fn get_user_trading_page(wallet: &str, sold: bool, before: Option<u64>, total: Option<u64>, limit: u8) -> Result<PositionPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = wallet.to_owned();
    tokio::task::spawn_blocking(move || trade_read::positions_page(&wallet, sold, before, total, limit, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Position page read interrupted")?
}

/// Позиции, которые пользователь когда-то держал, но ПРОДАЛ на вторичке.
/// Контракт при `buyBet` меняет владельца, но оставляет betId в списке продавца —
/// на этом и ловим. Нужно экрану истории: продавцу надо показать «продана»,
/// а не «выиграли/проиграли» по чужому теперь исходу.
pub async fn get_user_sold_positions(user_address: &str) -> Result<Vec<PositionData>, String> {
    collect_user_positions(user_address, false).await
}

/// mine=true — вернуть только те позиции, которыми пользователь владеет СЕЙЧАС;
/// mine=false — только те, что он потерял (продал на вторичке).
async fn collect_user_positions(user_address: &str, mine: bool) -> Result<Vec<PositionData>, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = user_address.to_owned();
    tokio::task::spawn_blocking(move || trade_read::user_positions(&wallet, mine, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Position history read interrupted")?
}

pub async fn get_listing(bet_id: u64) -> Result<ListingData, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || trade_read::read_listing(bet_id, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Listing read interrupted")?
}

pub async fn get_active_listings(offset: u64, limit: u8, expected_revision: Option<String>) -> Result<ListingPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        let key = index_cache::SnapshotKey::new(&account,"")?;
        trade_read::cached_page(offset,limit,expected_revision.as_deref(),key,&ACTIVE_INDEX_CACHE,|name,input| {
            run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)
        })
    }).await.map_err(|_| "Listing page read interrupted")?
}

/// Watcher reads the complete validated index from one immutable snapshot.
pub async fn get_active_listing_ids() -> Result<Vec<u64>, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || trade_read::active_ids(|name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Listing index read interrupted")?
}

// ── Этап Б: Создание события ─────────────────────────────────────────────────

// PM5: ровно 2 исхода (outcome1/outcome2), вместо переменного списка в PM4.
// outcomes должен содержать ровно 2 элемента — проверяется в create_event().
fn build_create_event_payload(
    title: &str,
    outcomes: &[String],
    category: &str,
    sources: &str,
    conditions: &str,
    betting_deadline: u32,
    deadline: u32,
    wants_fee: bool,
    is_private: bool,
    opponent_address: &str,
    creator_outcome: u8,
    bet_token: u32,
) -> Result<tvm_types::Cell, String> {
    if outcomes.len() != 2 {
        return Err("PM5 принимает ровно 2 исхода".into());
    }
    let pm_contract =
        Contract::load(PM_ABI_JSON.as_bytes()).map_err(|e| format!("load PM ABI: {}", e))?;
    let pm_func: &Function = pm_contract
        .function("createEventWithBettingDeadline")
        .map_err(|e| format!("createEventWithBettingDeadline func: {}", e))?;

    let opponent_token = if is_private {
        make_addr_token("opponent", opponent_address)?
    } else {
        make_addr_token(
            "opponent",
            "0:0000000000000000000000000000000000000000000000000000000000000000",
        )?
    };

    pm_func
        .encode_input(
            &Default::default(),
            &[
                Token::new("title", TokenValue::String(title.to_string())),
                Token::new("outcome1", TokenValue::String(outcomes[0].clone())),
                Token::new("outcome2", TokenValue::String(outcomes[1].clone())),
                Token::new("category", TokenValue::String(category.to_string())),
                Token::new("sources", TokenValue::String(sources.to_string())),
                Token::new("conditions", TokenValue::String(conditions.to_string())),
                Token::new(
                    "bettingDeadline",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(betting_deadline),
                        size: 32,
                    }),
                ),
                Token::new(
                    "deadline",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(deadline),
                        size: 32,
                    }),
                ),
                Token::new("wantsFee", TokenValue::Bool(wants_fee)),
                Token::new("isPrivate", TokenValue::Bool(is_private)),
                opponent_token,
                Token::new(
                    "creatorOutcome",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(creator_outcome as u32),
                        size: 8,
                    }),
                ),
                Token::new(
                    "betToken",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(bet_token),
                        size: 32,
                    }),
                ),
            ],
            true,
            None,
            None,
        )
        .map_err(|e| format!("encode_input createEventWithBettingDeadline: {}", e))?
        .into_cell()
        .map_err(|e| format!("payload cell: {}", e))
}

fn prepare_pm_payload_via_pn(
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    payload_cell: tvm_types::Cell,
    cc_map: std::collections::BTreeMap<String, TokenValue>,
    // Больше не используются для живого запроса газа (см. комментарий ниже) —
    // оставлены в сигнатуре, чтобы не трогать все 8+ мест вызова без нужды.
    _gas_getter: &str,
    _gas_head_tokens: Vec<Token>,
) -> Result<crate::blockchain::PreparedExternalMessage, String> {
    let pm_addr = parse_pm_address()?;
    // Заплатка B (12.07.2026, PM5_GAS_TEST_LOG.md): все функции PM5, отправленные
    // через этот путь, имеют tvm.accept() первой строкой и платят газ из своего
    // баланса сами (субсидируется DappConfig) — прикладываемое значение нужно
    // только чтобы сообщение дошло и начало исполняться.
    //
    // Живые геттеры estimateXxxGas() у ВСЕХ функций контракта (не только у
    // createEvent) откалиброваны 08.07.2026 — ДО того, как 12.07.2026 в них
    // добавили tvm.accept(). После этого патча ни один из них не пересчитали:
    // все они по-прежнему возвращают старое, многократно завышенное значение.
    // Для createEvent это нашли и починили 28.07.2026 (§18) — здесь тот же
    // фикс распространён на остальные 13 операций, что идут через этот общий
    // путь (accept/reject/requestPublication, propose/confirm/dispute приватного
    // результата, вся вторичка). Проверено живой транзакцией 06.08.2026
    // (placeBet, событие #11): 0.001 VMSHELL с избытком достаточно. Разбор —
    // PM5.md §27.6/§28.5.
    let dynamic_gas: u128 = 1_000_000; // 0.001 VMSHELL — проверенный минимум
    let input = vec![
        Token::new("dest", TokenValue::Address(pm_addr)),
        Token::new(
            "value",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(dynamic_gas),
                size: 128,
            }),
        ),
        Token::new("payload", TokenValue::Cell(payload_cell)),
        Token::new("bounce", TokenValue::Bool(true)),
        Token::new(
            "cc",
            TokenValue::Map(
                tvm_abi::ParamType::Uint(32),
                tvm_abi::ParamType::VarUint(32),
                cc_map,
            ),
        ),
    ];
    crate::blockchain::prepare_external_message(
        &pn_address,
        PN_ABI_JSON,
        "execute",
        &input,
        seckey_hex,
        pubkey_hex,
        DAPP_ID,
    )
}

async fn send_recorded_creation(
    journal: &MarketJournal, prepared: crate::blockchain::PreparedExternalMessage,
    wallet: &str, private: bool, deadline: u32, bet_token: u32,
) -> Result<(String, u64), String> {
    let message_id = prepared.message_id.clone();
    let entry = MarketOperation { message_id: message_id.clone(), wallet: wallet.to_owned(),
        private, deadline, bet_token, expires_at: prepared.expires_at, created_at: now_millis(),
        outcome: MarketOutcome::Pending, bet: None, dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    let accepted = format!("accepted:{message_id}");
    creation_operations::record_and_confirm(journal, entry,
        crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_created(&accepted, wallet, private, deadline)).await
}

pub async fn recheck_operations(journal: &MarketJournal, wallet: &str) -> Result<Vec<MarketOperation>, String> {
    for entry in journal.list(wallet)?.into_iter().filter(|e| e.outcome == MarketOutcome::Pending) {
        let outcome = match creation_receipt::recheck(&entry).await {
            Some(outcome) => Some(outcome),
            None => recovery::cancelled_state(&entry).await,
        };
        if let Some(outcome) = outcome {
            journal.finish(wallet, &entry.message_id, outcome)?;
        }
    }
    journal.list(wallet)
}

/// Порог быстрой проверки баланса VMSHELL перед createEvent — с запасом над
/// проверенным минимумом (0.001 VMSHELL, FALLBACK_GAS в execute_pm_payload_via_pn)
/// поверх комиссии за исходящее сообщение кошелька. Вынесено в константу
/// модуля 02.08.2026, чтобы create_events_multi_token могла честно проверить
/// газ на ВСЕ создаваемые события сразу (× число токенов), а не только на
/// первое из них.
const MIN_VMSHELL_FOR_CREATE_EVENT_NANO: u128 = 10_000_000; // 0.01 VMSHELL

/// Пачка уже проверила общий технический баланс до первой отправки.
#[derive(Clone, Copy)]
struct CreateEventPreflight;

/// Создать событие на маркете через PN.execute → PM.createEvent.
/// `preflight` передаётся только из создания пачки, где баланс уже проверен.
async fn create_event_with_preflight(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    title: &str,
    outcomes: &[String],
    category: &str,
    sources: &str,
    conditions: &str,
    betting_deadline: u32,
    deadline: u32,
    wants_fee: bool,
    deposit_nackl_nano: u128,
    bet_token: u32,
    preflight: Option<CreateEventPreflight>,
    reviewed: &CreationQuote,
) -> Result<(String, u64), String> {
    if title.is_empty() {
        return Err("Название события не может быть пустым".into());
    }
    if outcomes.len() != 2 {
        return Err("PM5 принимает ровно 2 исхода".into());
    }

    // Быстрая проверка газа ДО отправки. Раньше при нехватке VMSHELL транзакция
    // уходила в сеть, ожидала подтверждения и только потом показывала
    // общую ошибку "событие не появилось" — пользователь не понимал
    // причину. Порог с запасом (0.01 VMSHELL) покрывает саму createEvent (0.001,
    // см. FALLBACK_GAS в execute_pm_payload_via_pn) плюс комиссию за исходящее
    // сообщение кошелька — считать её точно тут не нужно, цель проверки быстро
    // отсеять явно пустой кошелёк, а не быть последней линией защиты.
    if preflight.is_none() {
        let balance_nano = crate::blockchain::get_vmshell_balance_nano(pn_address).await?;
        if balance_nano < MIN_VMSHELL_FOR_CREATE_EVENT_NANO {
            return Err("Временно недоступен технический резерв для создания события. Попробуйте ещё раз позже.".to_string());
        }
    }

    let payload_cell = build_create_event_payload(
        title,
        outcomes,
        category,
        sources,
        conditions,
        betting_deadline,
        deadline,
        wants_fee,
        false,
        "0:0000000000000000000000000000000000000000000000000000000000000000",
        0,
        bet_token,
    )?;

    // Газ + депозит через cc поле, в валюте события (было жёстко "1"=NACKL).
    // Тип значения: VarUint(32) согласно PN ABI: "map(uint32, varuint32)"
    let mut cc_map: std::collections::BTreeMap<String, TokenValue> = Default::default();
    cc_map.insert(
        token_id_str(bet_token)?.to_string(),
        TokenValue::VarUint(32, num_bigint::BigUint::from(deposit_nackl_nano)),
    );
    let current = get_creation_quote(pn_address, bet_token, false, wants_fee).await?;
    creation_cost::validate_review(&current, reviewed, deposit_nackl_nano,
        betting_deadline, deadline, now_millis() / 1000)?;
    check_creation_balance(pn_address, bet_token, deposit_nackl_nano).await?;
    let prepared = prepare_pm_payload_via_pn(
        pubkey_hex,
        seckey_hex,
        pn_address,
        payload_cell,
        cc_map,
        "estimateCreateEventGas",
        vec![],
    )?;
    send_recorded_creation(journal, prepared, pn_address, false, deadline, bet_token).await
}

/// Создать одно публичное событие. Отдельная команда сохраняет полную
/// самостоятельную проверку баланса перед отправкой и результата после неё.
pub async fn create_event(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    title: &str,
    outcomes: &[String],
    category: &str,
    sources: &str,
    conditions: &str,
    betting_deadline: u32,
    deadline: u32,
    wants_fee: bool,
    deposit_nackl_nano: u128,
    bet_token: u32,
    reviewed: &CreationQuote,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    create_event_with_preflight(
        journal,
        pubkey_hex,
        seckey_hex,
        pn_address,
        title,
        outcomes,
        category,
        sources,
        conditions,
        betting_deadline,
        deadline,
        wants_fee,
        deposit_nackl_nano,
        bet_token,
        None,
        reviewed,
    )
    .await.map(|(message, _)| message)
}

/// Один токен из запроса на создание нескольких событий сразу (одно и то же
/// название/условия/дедлайн, но каждое — в своей валюте). deposit_nano —
/// строка (Tauri не поддерживает u128 напрямую), сумма залога + сбора
/// платформы по зафиксированным перед подтверждением условиям quote.
// rename_all — обязательно: JS шлёт объекты camelCase ({ betToken, depositNano }),
// а Tauri автоматически переименовывает в camelCase только имена параметров
// САМОЙ команды (tokens: Vec<...>), но не поля внутри вложенных структур.
// Без этого атрибута serde ждёт буквально "bet_token"/"deposit_nano" в JSON и
// падает с "missing field bet_token" на каждом вызове — найдено живым тестом
// на телефоне 02.08.2026 (первая сборка 0.1.69 была с этим багом).
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiTokenCreateInput {
    pub bet_token: u32,
    pub deposit_nano: String,
    pub quote: CreationQuote,
}

/// Результат создания одного события из пачки — успех или ошибка по каждому
/// токену отдельно. На цепочке нет отката: если 2 из 3 событий уже созданы,
/// а третье упало — это НЕ ошибка всего вызова, а частичный успех, который
/// нужно явно показать пользователю (см. market-create.js).
#[derive(Debug, Clone, serde::Serialize)]
pub struct TokenCreateOutcome {
    pub bet_token: u32,
    pub success: bool,
    /// Unknown outcome: never offer an automatic paid retry.
    pub pending: bool,
    pub event_id: Option<u64>,
    pub msg_id: Option<String>,
    pub error: Option<String>,
}

/// Создать одно и то же событие сразу в нескольких токенах (один вызов
/// createEvent на контракте — на каждый токен, контракт не поддерживает
/// "одно событие — несколько валют", см. обсуждение 02.08.2026:
/// new_apk_plan_21.5.26.md §37). Название/исходы/категория/источники/дедлайн/
/// wantsFee — общие для всех, залог и валюта — свои у каждого элемента tokens.
///
/// Проверка баланса VMSHELL — ОДИН раз на всю пачку ДО первой отправки
/// (а не по одной перед каждым create_event, как раньше) — иначе можно было
/// бы попасть в ситуацию "первые 1-2 события создались, а на третьем не
/// хватило газа на середине цикла", которую сам пользователь и попросил
/// исключить. Эта же успешная проверка передаётся каждому созданию в пачке:
/// повторно читать те же данные перед первой отправкой не требуется.
pub async fn create_events_multi_token(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    title: &str,
    outcomes: &[String],
    category: &str,
    sources: &str,
    conditions: &str,
    betting_deadline: u32,
    deadline: u32,
    wants_fee: bool,
    tokens: &[MultiTokenCreateInput],
) -> Result<Vec<TokenCreateOutcome>, String> {
    journal.ensure_clear(pn_address)?;
    // Validate every entry and its current terms before the first irreversible send.
    let amounts = creation_cost::validate_batch(tokens)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    for (t, amount) in tokens.iter().zip(&amounts) {
        let current = creation_cost::from_snapshot(pn_address, t.bet_token, false, wants_fee, now_millis() / 1000,
            |name, input| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input))?;
        creation_cost::validate_review(&current, &t.quote, *amount, betting_deadline, deadline, now_millis() / 1000)?;
        check_creation_balance(pn_address, t.bet_token, *amount).await?;
    }

    let required_vmshell_nano = MIN_VMSHELL_FOR_CREATE_EVENT_NANO * tokens.len() as u128;
    let balance_nano = crate::blockchain::get_vmshell_balance_nano(pn_address).await?;
    if balance_nano < required_vmshell_nano {
        let word = match tokens.len() {
            1 => "событие",
            2..=4 => "события",
            _ => "событий",
        };
        return Err(format!(
            "Временно недоступен технический резерв для создания {}. Попробуйте ещё раз позже.",
            word,
        ));
    }

    let mut results = Vec::with_capacity(tokens.len());
    let mut pending = false;
    for (t, deposit_nano) in tokens.iter().zip(amounts) {
        if pending {
            results.push(TokenCreateOutcome {
                bet_token: t.bet_token, success: false, pending: false,
                event_id: None, msg_id: None,
                error: Some("Not sent: confirm the previous creation before continuing.".into()),
            });
            continue;
        }
        let outcome = match create_event_with_preflight(
            journal,
            pubkey_hex,
            seckey_hex,
            pn_address,
            title,
            outcomes,
            category,
            sources,
            conditions,
            betting_deadline,
            deadline,
            wants_fee,
            deposit_nano,
            t.bet_token,
            Some(CreateEventPreflight),
            &t.quote,
        )
        .await
        {
            Ok((msg_id, event_id)) => {
                TokenCreateOutcome {
                    bet_token: t.bet_token,
                    success: true,
                    pending: false,
                    event_id: Some(event_id),
                    msg_id: Some(msg_id),
                    error: None,
                }
            }
            Err(e) => {
                pending = e.starts_with(creation_receipt::PENDING_PREFIX);
                TokenCreateOutcome {
                    bet_token: t.bet_token, success: false, pending,
                    event_id: None, msg_id: None, error: Some(e),
                }
            },
        };
        results.push(outcome);
    }

    Ok(results)
}

pub async fn create_private_bet(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    draft: &PrivateBetDraft,
    reviewed: &CreationQuote,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    if draft.title.trim().is_empty() {
        return Err("Название пари не может быть пустым".into());
    }
    if draft.outcomes.len() != 2 {
        return Err("Для частного пари нужно ровно 2 исхода".into());
    }
    if draft.creator_outcome == 0 || draft.creator_outcome > 2 {
        return Err("Исход создателя должен быть 1 или 2".into());
    }

    let opponent = crate::blockchain::to_legacy_address(&draft.opponent_address);
    if !creation_receipt::same_address(&draft.opponent_address, &opponent)
        || creation_receipt::same_address(pn_address, &opponent)
        || opponent == "0:0000000000000000000000000000000000000000000000000000000000000000" {
        return Err("Недопустимый адрес оппонента частного пари.".into());
    }
    let payload_cell = build_create_event_payload(
        &draft.title,
        &draft.outcomes,
        "private",
        &draft.sources,
        &draft.conditions,
        draft.betting_deadline,
        draft.deadline,
        draft.wants_fee,
        true,
        &draft.opponent_address,
        draft.creator_outcome,
        draft.bet_token,
    )?;
    let mut cc_map: std::collections::BTreeMap<String, TokenValue> = Default::default();
    cc_map.insert(
        token_id_str(draft.bet_token)?.to_string(),
        TokenValue::VarUint(32, num_bigint::BigUint::from(draft.deposit_nackl_nano)),
    );
    if draft.wants_fee { return Err("Комиссия создателя частного пари должна быть выключена.".into()); }
    let current = get_creation_quote(pn_address, draft.bet_token, true, false).await?;
    creation_cost::validate_review(&current, reviewed, draft.deposit_nackl_nano,
        draft.betting_deadline, draft.deadline, now_millis() / 1000)?;
    check_creation_balance(pn_address, draft.bet_token, draft.deposit_nackl_nano).await?;
    let prepared = prepare_pm_payload_via_pn(
        pubkey_hex,
        seckey_hex,
        pn_address,
        payload_cell,
        cc_map,
        "estimateCreateEventGas",
        vec![],
    )?;
    let (message_id, _) = send_recorded_creation(journal, prepared, pn_address, true, draft.deadline, draft.bet_token).await?;
    Ok(message_id)
}

// ── Этап В: Ставка ───────────────────────────────────────────────────────────

/// Сделать ставку через PN.execute → PM.placeBet
/// bet_nackl_nano — сумма ставки в нано валюты события (bet_token)
/// bet_token — токен события (1=NACKL/2=SHELL/3=USDC), контракт сам знает
/// какой токен у события (eventToken[eventId]) и требует именно его —
/// здесь нужен только чтобы положить сумму в cc под правильным ключом.
pub async fn place_bet(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    event_id: u64,
    outcome_index: u8,
    bet_nackl_nano: u128,
    bet_token: u32,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    if event_id == 0 || outcome_index == 0 { return Err("Invalid event or outcome".into()); }
    if bet_nackl_nano == 0 {
        return Err("Сумма ставки должна быть больше нуля".into());
    }

    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = pn_address.to_owned();
    tokio::task::spawn_blocking(move || betting::validate_from_snapshot(
        event_id, &wallet, outcome_index, bet_nackl_nano, bet_token, now_millis() / 1000,
        |name, input| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input),
    )).await.map_err(|_| "Проверка ставки прервана")??;
    let wallet_account = fetch_account_boc_mode(pn_address, false).await?;
    let balance = wallet_account.balance().ok_or("Баланс кошелька недоступен")?;
    let balances = crate::blockchain::ecc_balances_nano(balance)?;
    betting::validate_balance(bet_nackl_nano, *balances.get(&bet_token).ok_or("Валюта ставки не поддерживается")?)?;
    funds::from_balance(Some(balance), None, 0)?;

    let pm_addr = parse_pm_address()?;

    // Кодируем PM.placeBet как payload
    let pm_contract =
        Contract::load(PM_ABI_JSON.as_bytes()).map_err(|e| format!("load PM ABI: {}", e))?;
    let pm_func: &Function = pm_contract
        .function("placeBet")
        .map_err(|e| format!("placeBet func: {}", e))?;

    let payload_builder = pm_func
        .encode_input(
            &Default::default(),
            &[
                Token::new(
                    "eventId",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(event_id),
                        size: 64,
                    }),
                ),
                Token::new(
                    "outcomeIndex",
                    TokenValue::Uint(tvm_abi::Uint {
                        number: num_bigint::BigUint::from(outcome_index as u32),
                        size: 8,
                    }),
                ),
            ],
            true,
            None,
            None,
        )
        .map_err(|e| format!("encode_input placeBet: {}", e))?;

    let payload_cell = payload_builder
        .into_cell()
        .map_err(|e| format!("payload cell: {}", e))?;

    // Ставка в валюте события через cc поле (было жёстко "1"=NACKL).
    // Тип значения: VarUint(32) согласно PN ABI: "map(uint32, varuint32)"
    let mut cc_map: std::collections::BTreeMap<String, TokenValue> = Default::default();
    cc_map.insert(
        token_id_str(bet_token)?.to_string(),
        TokenValue::VarUint(32, num_bigint::BigUint::from(bet_nackl_nano)),
    );
    // Живой геттер estimatePlaceBetGas() не пересчитан после того, как в
    // контракт добавили tvm.accept() (§12.5-12.6) — возвращает старое,
    // многократно завышенное значение (0.217 VMSHELL для события #11 при
    // проверке 06.08.2026, реально хватило 0.001). Тот же фикс, что раньше
    // применили только к createEvent (§18) — см. PM5.md §27.6/§28.5.
    let dynamic_gas: u128 = 1_000_000; // 0.001 VMSHELL — проверенный минимум

    let input = vec![
        Token::new("dest", TokenValue::Address(pm_addr)),
        Token::new(
            "value",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(dynamic_gas),
                size: 128,
            }),
        ),
        Token::new("payload", TokenValue::Cell(payload_cell)),
        Token::new("bounce", TokenValue::Bool(true)),
        Token::new(
            "cc",
            TokenValue::Map(
                tvm_abi::ParamType::Uint(32),
                tvm_abi::ParamType::VarUint(32),
                cc_map,
            ),
        ),
    ];

    let prepared = crate::blockchain::prepare_external_message(
        pn_address, PN_ABI_JSON, "execute", &input, seckey_hex, pubkey_hex, DAPP_ID,
    )?;
    let request = BetRequest { invitation: false, event_id, outcome_index, amount: bet_nackl_nano.to_string() };
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.to_owned(),
        private: false, deadline: 0, bet_token, expires_at: prepared.expires_at,
        created_at: now_millis(), outcome: MarketOutcome::Pending, bet: Some(request.clone()), dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    let (message_id, _) = creation_operations::record_and_confirm(journal, entry,
        crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_bet(&prepared.message_id, pn_address, &request, bet_token)).await?;
    Ok(message_id)
}

// ── Этап Г: Результаты и выплаты ────────────────────────────────────────────

/// Announce the selected public outcome; only the creator, inside the actual resolution window.
pub async fn resolve_event(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64, winner_index: u8,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = pn_address.to_owned();
    let (request, bet_token) = tokio::task::spawn_blocking(move || settlement::resolution_from_snapshot(
        event_id, &wallet, winner_index, now_millis() / 1000, |name, input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })).await.map_err(|_| "Resolution read interrupted")??;
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, "resolveEvent",
        vec![event_id_token(event_id),Token::new("winner",TokenValue::Uint(AbiUint::new(winner_index as u128,8)))],
        std::collections::BTreeMap::new(), "", vec![])?;
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.into(), private: false,
        deadline: 0, bet_token, expires_at: prepared.expires_at, created_at: now_millis(), outcome: MarketOutcome::Pending,
        bet: None, dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: None, resolution: Some(request.clone()), cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_progress(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_resolution(&prepared.message_id, pn_address, &request, bet_token)).await
}

/// Cancel an empty event or an unaccepted invitation after checking the creator's current rights.
pub async fn cancel_event(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str,
    event_id: u64, expected_refund_mode: u8,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = pn_address.to_owned();
    let (request, bet_token) = tokio::task::spawn_blocking(move || settlement::cancellation_from_snapshot(
        event_id, &wallet, expected_refund_mode, now_millis() / 1000, |name, input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })).await.map_err(|_| "Cancellation read interrupted")??;
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, "cancelEvent",
        vec![event_id_token(event_id)], std::collections::BTreeMap::new(), "", vec![])?;
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.into(), private: false,
        deadline: 0, bet_token, expires_at: prepared.expires_at, created_at: now_millis(), outcome: MarketOutcome::Pending,
        bet: None, dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: None,
        resolution: None, cancellation: Some(request.clone()), private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_progress(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_cancellation(&prepared.message_id, pn_address, &request, bet_token)).await
}

/// Обычный спор по позиции в период охлаждения.
pub async fn open_dispute(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str,
    pn_address: &str, event_id: u64,
    reviewed: &DisputeQuote,
) -> Result<String, String> {
    send_recorded_dispute(journal, pubkey_hex, seckey_hex, pn_address, event_id, false, reviewed).await
}

async fn send_recorded_dispute(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str,
    pn_address: &str, event_id: u64, private_result: bool,
    reviewed: &DisputeQuote,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    if event_id == 0 { return Err("Invalid event".into()); }
    let mut tokens = vec![event_id_token(event_id)];
    if !private_result { tokens.push(Token::new("comment", TokenValue::String(String::new()))); }
    let current=get_dispute_quote(event_id,pn_address,private_result).await?;
    participation::validate_review(&current,reviewed)?;
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address,
        if private_result { "disputePrivateResult" } else { "openDispute" },
        tokens, std::collections::BTreeMap::new(), "", vec![])?;
    // Only network gas is attached; a dispute does not transfer stake tokens.
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.to_owned(),
        private: private_result, deadline: 0, bet_token: 0, expires_at: prepared.expires_at,
        created_at: now_millis(), outcome: MarketOutcome::Pending, bet: None,
        dispute: Some(DisputeRequest { event_id, private_result }), purchase: None, claim: None, settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    let (message_id, _) = creation_operations::record_and_confirm(journal, entry,
        crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_dispute(&prepared.message_id, pn_address, event_id)).await?;
    Ok(message_id)
}

/// Trigger the specific expired deadline; never infer cancellation from network acceptance.
pub async fn trigger_timeout(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64, expected_refund_mode: u8, reviewed_dispute_deadline: Option<u32>,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let (request, bet_token) = tokio::task::spawn_blocking(move || {
        let get=|name:&str,input:&[Token]|run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input);
        if expected_refund_mode==2 {
            settlement::dispute_timeout_from_snapshot(event_id,reviewed_dispute_deadline.ok_or("Откройте подтверждение срока спора заново.")?,now_millis()/1000,get)
        } else {settlement::timeout_from_snapshot(event_id,now_millis()/1000,get)}
    }).await.map_err(|_| "Timeout read interrupted")??;
    if request.refund_mode != expected_refund_mode { return Err("Условия возврата изменились. Откройте событие заново.".into()); }
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, if request.refund_mode==2 {"continueAutoSettlement"}else{"triggerTimeout"},
        vec![event_id_token(event_id)], std::collections::BTreeMap::new(), "", vec![])?;
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.into(), private: false,
        deadline: 0, bet_token, expires_at: prepared.expires_at, created_at: now_millis(), outcome: MarketOutcome::Pending,
        bet: None, dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: Some(request.clone()), resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_progress(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_timeout(&prepared.message_id, pn_address, &request, bet_token)).await
}

/// Finalize only after cooling; the durable result is tied to this exact message chain.
pub async fn finalize_event(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let (request, bet_token) = tokio::task::spawn_blocking(move || settlement::finalization_from_snapshot(
        event_id, now_millis() / 1000, |name, input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })).await.map_err(|_| "Finalization read interrupted")??;
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, "finalizeEvent",
        vec![event_id_token(event_id)], std::collections::BTreeMap::new(), "", vec![])?;
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.into(), private: false,
        deadline: 0, bet_token, expires_at: prepared.expires_at, created_at: now_millis(), outcome: MarketOutcome::Pending,
        bet: None, dispute: None, purchase: None, claim: None, settlement: None, finalization: Some(request.clone()), timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_progress(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_finalization(&prepared.message_id, pn_address, &request, bet_token)).await
}

pub async fn get_market_settlement_state(event_id: u64) -> Result<SettlementState, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || settlement::from_snapshot(event_id, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Settlement read interrupted")?
}

pub async fn continue_market_settlement(journal: &MarketJournal, pubkey: &str, seckey: &str, wallet: &str, event_id: u64) -> Result<MarketOutcome, String> {
    journal.ensure_clear(wallet)?;
    let state = get_market_settlement_state(event_id).await?;
    if !state.can_continue { return Err("Settlement is frozen, unavailable or already processed. Refresh the event.".into()); }
    let request = SettlementRequest { event_id, start_index: state.next_index, total: state.total };
    check_market_funds(wallet,None,0).await?;
    let prepared = prepare_private_action(pubkey, seckey, wallet, "continueAutoSettlement", vec![event_id_token(event_id)],
        std::collections::BTreeMap::new(), "", vec![])?;
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: wallet.into(), private: false,
        deadline: 0, bet_token: state.bet_token, expires_at: prepared.expires_at, created_at: now_millis(),
        outcome: MarketOutcome::Pending, bet: None, dispute: None, purchase: None, claim: None, settlement: Some(request.clone()), finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_progress(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_settlement(&prepared.message_id, wallet, &request, state.bet_token)).await
}

pub async fn claim_winnings(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str,
    event_id: u64, bet_id: u64, expected_amount: &str, bet_token: u32,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let quote = get_market_claim_quote(event_id, pn_address).await?;
    let position = quote.positions.iter().find(|p| p.bet_id == bet_id)
        .ok_or("Position has no available payout. Refresh the event.")?;
    if quote.bet_token != bet_token || position.amount != expected_amount {
        return Err("Payout conditions changed. Reopen the payout before confirming.".into());
    }
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, "claimPosition",
        vec![Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128,64)))],
        std::collections::BTreeMap::new(), "", vec![])?;
    let request = ClaimRequest { event_id, bet_id: Some(bet_id), expected_amount: Some(position.amount.clone()) };
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.to_owned(),
        private: false, deadline: 0, bet_token, expires_at: prepared.expires_at,
        created_at: now_millis(), outcome: MarketOutcome::Pending, bet: None, dispute: None, purchase: None,
        claim: Some(request.clone()), settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    creation_operations::record_claim(journal, entry, crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_claim(&prepared.message_id, pn_address, &request, bet_token)).await
}

pub async fn estimate_create_event_fee(
    _pubkey_hex: &str,
    _pn_address: &str,
    title: &str,
    outcomes: &[String],
    category: &str,
    sources: &str,
    conditions: &str,
    betting_deadline: u32,
    deadline: u32,
    wants_fee: bool,
    deposit_nackl_nano: u128,
    bet_token: u32,
) -> Result<FeeQuote, String> {
    let payload_cell = build_create_event_payload(
        title,
        outcomes,
        category,
        sources,
        conditions,
        betting_deadline,
        deadline,
        wants_fee,
        false,
        "0:0000000000000000000000000000000000000000000000000000000000000000",
        0,
        bet_token,
    )?;
    // Показ ДО подтверждения должен совпадать с тем, что реально спишется при
    // отправке (см. execute_pm_payload_via_pn) — та же причина: живой геттер
    // estimateCreateEventGas() не пересчитан после добавления tvm.accept()
    // и всё ещё возвращает старое завышенное значение, поэтому не запрашиваем
    // его вовсе и берём проверенный живой транзакцией минимум без запаса.
    const CREATE_EVENT_GAS_NANO: u128 = 1_000_000; // 0.001 VMSHELL — PM5_GAS_TEST_LOG.md, шаг №5
    let shell_fee = estimate_pm_service_fee(0, 0, payload_cell)
        .await
        .unwrap_or(0);
    Ok(FeeQuote {
        vmshell_nano: CREATE_EVENT_GAS_NANO.to_string(),
        shell_fee_nano: shell_fee.to_string(),
        nackl_fee_nano: deposit_nackl_nano.to_string(),
    })
}

pub async fn estimate_create_private_bet_fee(
    _pubkey_hex: &str,
    _pn_address: &str,
    draft: &PrivateBetDraft,
) -> Result<FeeQuote, String> {
    let payload_cell = build_create_event_payload(
        &draft.title,
        &draft.outcomes,
        "private",
        &draft.sources,
        &draft.conditions,
        draft.betting_deadline,
        draft.deadline,
        draft.wants_fee,
        true,
        &draft.opponent_address,
        draft.creator_outcome,
        draft.bet_token,
    )?;
    // Живой геттер estimateCreateEventGas() не пересчитан после добавления
    // tvm.accept() (см. комментарий в execute_pm_payload_via_pn) — не
    // запрашиваем его, берём проверенный живой транзакцией минимум без запаса.
    const CREATE_EVENT_GAS_NANO: u128 = 1_000_000; // 0.001 VMSHELL — PM5_GAS_TEST_LOG.md, шаг №5
    let shell_fee = estimate_pm_service_fee(0, 0, payload_cell)
        .await
        .unwrap_or(0);
    Ok(FeeQuote {
        vmshell_nano: CREATE_EVENT_GAS_NANO.to_string(),
        shell_fee_nano: shell_fee.to_string(),
        nackl_fee_nano: draft.deposit_nackl_nano.to_string(),
    })
}

pub async fn estimate_event_action_fee(
    _pubkey_hex: &str,
    pn_address: &str,
    action: &str,
    event_id: u64,
) -> Result<FeeQuote, String> {
    let pm_contract =
        Contract::load(PM_ABI_JSON.as_bytes()).map_err(|e| format!("load PM ABI: {}", e))?;
    let claimant_token = make_addr_token("claimant", pn_address)?;
    let (func_name, tokens, gas_getter, gas_head_tokens): (&str, Vec<Token>, &str, Vec<Token>) =
        match action {
            "place_bet" => (
                "placeBet",
                vec![
                    event_id_token(event_id),
                    Token::new(
                        "outcomeIndex",
                        TokenValue::Uint(tvm_abi::Uint {
                            number: num_bigint::BigUint::from(1u32),
                            size: 8,
                        }),
                    ),
                ],
                "estimatePlaceBetGas",
                vec![event_id_token(event_id)],
            ),
            "resolve" => (
                "resolveEvent",
                vec![
                    event_id_token(event_id),
                    Token::new(
                        "winner",
                        TokenValue::Uint(tvm_abi::Uint {
                            number: num_bigint::BigUint::from(1u32),
                            size: 8,
                        }),
                    ),
                ],
                "estimateResolveEventGas",
                vec![event_id_token(event_id)],
            ),
            "cancel" => (
                "cancelEvent",
                vec![event_id_token(event_id)],
                "estimateCancelEventGas",
                vec![event_id_token(event_id)],
            ),
            "dispute" => (
                "openDispute",
                vec![
                    event_id_token(event_id),
                    Token::new("comment", TokenValue::String(String::new())),
                ],
                "estimateOpenDisputeGas",
                vec![event_id_token(event_id)],
            ),
            "finalize" => (
                "finalizeEvent",
                vec![event_id_token(event_id)],
                "estimateFinalizeEventGas",
                vec![event_id_token(event_id)],
            ),
            "timeout" => (
                "triggerTimeout",
                vec![event_id_token(event_id)],
                "estimateTriggerTimeoutGas",
                vec![event_id_token(event_id)],
            ),
            "claim" => (
                "claimWinnings",
                vec![event_id_token(event_id)],
                "estimateClaimWinningsGas",
                vec![event_id_token(event_id), claimant_token],
            ),
            "accept_private_invitation" => (
                "acceptInvitation",
                vec![event_id_token(event_id)],
                "estimateAcceptInvitationGas",
                vec![event_id_token(event_id)],
            ),
            "reject_private_invitation" => (
                "rejectInvitation",
                vec![event_id_token(event_id)],
                "estimateRejectInvitationGas",
                vec![],
            ),
            "request_private_publication" => (
                "requestPublication",
                vec![event_id_token(event_id)],
                "estimateRequestPublicationGas",
                vec![event_id_token(event_id)],
            ),
            "propose_private_result" => (
                "proposePrivateResult",
                vec![
                    event_id_token(event_id),
                    Token::new(
                        "winner",
                        TokenValue::Uint(tvm_abi::Uint {
                            number: num_bigint::BigUint::from(1u32),
                            size: 8,
                        }),
                    ),
                ],
                "estimateProposePrivateResultGas",
                vec![event_id_token(event_id)],
            ),
            "confirm_private_result" => (
                "confirmPrivateResult",
                vec![
                    event_id_token(event_id),
                    Token::new(
                        "winner",
                        TokenValue::Uint(tvm_abi::Uint {
                            number: num_bigint::BigUint::from(1u32),
                            size: 8,
                        }),
                    ),
                ],
                "estimateConfirmPrivateResultGas",
                vec![event_id_token(event_id)],
            ),
            "dispute_private_result" => (
                "disputePrivateResult",
                vec![event_id_token(event_id)],
                "estimateDisputePrivateResultGas",
                vec![event_id_token(event_id)],
            ),
            other => return Err(format!("Неизвестное действие маркета: {}", other)),
        };
    let payload_builder = pm_contract
        .function(func_name)
        .map_err(|e| format!("{} func: {}", func_name, e))?
        .encode_input(&Default::default(), &tokens, true, None, None)
        .map_err(|e| format!("encode {}: {}", func_name, e))?;
    let payload_cell = payload_builder
        .into_cell()
        .map_err(|e| format!("payload cell: {}", e))?;
    // Превью ДОЛЖНО совпадать с тем, что реально спишется при отправке (см.
    // execute_pm_payload_via_pn / place_bet и др.) — тот же фикс завышенного
    // живого геттера, см. PM5.md §27.6/§28.5.
    let _ = (gas_getter, gas_head_tokens);
    let vmshell: u128 = 1_000_000; // 0.001 VMSHELL — проверенный минимум
    let shell_fee = estimate_pm_service_fee(0, 0, payload_cell)
        .await
        .unwrap_or(0);
    Ok(FeeQuote {
        vmshell_nano: vmshell.to_string(),
        shell_fee_nano: shell_fee.to_string(),
        nackl_fee_nano: "0".to_string(),
    })
}

pub async fn get_private_invitation_ids(user_address: &str, offset: u64, limit: u8) -> Result<InvitationPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = user_address.to_owned();
    tokio::task::spawn_blocking(move || catalog::invitation_page(&wallet, offset, limit, |name, input| {
        run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
    })).await.map_err(|_| "Invitation page read interrupted")?
}

fn prepare_private_action(
    pubkey_hex: &str, seckey_hex: &str, pn_address: &str, func_name: &str,
    tokens: Vec<Token>, cc_map: std::collections::BTreeMap<String, TokenValue>,
    gas_getter: &str, gas_head_tokens: Vec<Token>,
) -> Result<crate::blockchain::PreparedExternalMessage, String> {
    let pm_contract =
        Contract::load(PM_ABI_JSON.as_bytes()).map_err(|e| format!("load PM ABI: {}", e))?;
    let payload_cell = pm_contract
        .function(func_name)
        .map_err(|e| format!("{} func: {}", func_name, e))?
        .encode_input(&Default::default(), &tokens, true, None, None)
        .map_err(|e| format!("encode {}: {}", func_name, e))?
        .into_cell()
        .map_err(|e| format!("payload cell: {}", e))?;
    prepare_pm_payload_via_pn(
        pubkey_hex,
        seckey_hex,
        pn_address,
        payload_cell,
        cc_map,
        gas_getter,
        gas_head_tokens,
    )
}

pub async fn get_private_invitation_quote(event_id: u64, wallet: &str) -> Result<InvitationQuote, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = wallet.to_owned();
    tokio::task::spawn_blocking(move || participation::invitation_from_snapshot(event_id, &wallet, now_millis()/1000,
        |name,input| run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)))
        .await.map_err(|_| "Не удалось прочитать приглашение")?
}

pub async fn get_dispute_quote(event_id:u64,wallet:&str,private_result:bool)->Result<DisputeQuote,String> {
    let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
    let wallet=wallet.to_owned();
    tokio::task::spawn_blocking(move || participation::dispute_from_snapshot(event_id,&wallet,private_result,now_millis()/1000,
        |name,input| run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)))
        .await.map_err(|_| "Не удалось прочитать условия спора")?
}

async fn check_market_funds(wallet:&str, token:Option<u32>, amount:u128)->Result<(),String> {
    let account=fetch_account_boc_mode(wallet,false).await?;
    funds::from_balance(account.balance(),token,amount)
}

/// bet_token — токен события (получить через get_event(event_id).bet_token
/// перед вызовом): контракт требует ставку оппонента ровно в этом токене.
pub async fn accept_private_invitation(
    journal: &MarketJournal,
    pubkey_hex: &str,
    seckey_hex: &str,
    pn_address: &str,
    event_id: u64,
    stake_nackl_nano: u128,
    bet_token: u32,
    reviewed: &InvitationQuote,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    let quote = get_private_invitation_quote(event_id, pn_address).await?;
    participation::validate_review(&quote, reviewed)?;
    if quote.bet_token != bet_token || quote.amount != stake_nackl_nano.to_string() {
        return Err("Invitation amount or currency changed. Reopen the invitation before paying.".into());
    }
    if stake_nackl_nano == 0 {
        return Err("Сумма принятия пари должна быть больше нуля".into());
    }
    let mut cc_map = std::collections::BTreeMap::new();
    cc_map.insert(
        token_id_str(bet_token)?.to_string(),
        TokenValue::VarUint(32, num_bigint::BigUint::from(stake_nackl_nano)),
    );
    check_market_funds(pn_address,Some(bet_token),stake_nackl_nano).await?;
    let prepared = prepare_private_action(
        pubkey_hex,
        seckey_hex,
        pn_address,
        "acceptInvitation",
        vec![Token::new(
            "eventId",
            TokenValue::Uint(AbiUint::new(event_id as u128, 64)),
        )],
        cc_map,
        "estimateAcceptInvitationGas",
        vec![event_id_token(event_id)],
    )?;
    let request = BetRequest { invitation: true, event_id, outcome_index: quote.outcome_index,
        amount: quote.amount };
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.to_owned(),
        private: true, deadline: 0, bet_token, expires_at: prepared.expires_at,
        created_at: now_millis(), outcome: MarketOutcome::Pending, bet: Some(request.clone()), dispute: None, purchase: None, claim: None, settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    let (message_id, _) = creation_operations::record_and_confirm(journal, entry,
        crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_bet(&prepared.message_id, pn_address, &request, bet_token)).await?;
    Ok(message_id)
}

pub async fn get_invitation_rejection_quote(event_id:u64,wallet:&str)->Result<InvitationRejectionQuote,String> {
    let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
    let wallet=wallet.to_owned();
    tokio::task::spawn_blocking(move || invitation_rejection::from_snapshot(event_id,&wallet,|name,input| {
        run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)
    })).await.map_err(|_| "Invitation rejection read interrupted")?
}

pub async fn reject_private_invitation(
    journal:&MarketJournal,pubkey_hex:&str,seckey_hex:&str,pn_address:&str,event_id:u64,
)->Result<MarketOutcome,String> {
    journal.ensure_clear(pn_address)?;
    let quote=get_invitation_rejection_quote(event_id,pn_address).await?;
    let request=InvitationRejectionRequest{event_id};
    check_market_funds(pn_address,None,0).await?;
    let prepared=prepare_private_action(pubkey_hex,seckey_hex,pn_address,"rejectInvitation",
        vec![event_id_token(event_id)],std::collections::BTreeMap::new(),"estimateRejectInvitationGas",vec![])?;
    let entry=MarketOperation {message_id:prepared.message_id.clone(),wallet:pn_address.into(),private:true,
        deadline:0,bet_token:quote.bet_token,expires_at:prepared.expires_at,created_at:now_millis(),outcome:MarketOutcome::Pending,
        bet:None,dispute:None,purchase:None,claim:None,settlement:None,finalization:None,timeout:None,resolution:None,
        cancellation:None,private_result:None,listing:None,admin:None,publication:None,invitation_rejection:Some(request.clone())};
    creation_operations::record_progress(journal,entry,crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_invitation_rejection(&prepared.message_id,pn_address,&request)).await
}

pub async fn get_publication_quote(event_id:u64,wallet:&str)->Result<PublicationQuote,String> {
    let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
    let wallet=wallet.to_owned();
    tokio::task::spawn_blocking(move || publication::from_snapshot(event_id,&wallet,now_millis()/1000,|name,input| {
        run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)
    })).await.map_err(|_| "Publication read interrupted")?
}

pub async fn request_private_publication(
    journal:&MarketJournal,pubkey_hex:&str,seckey_hex:&str,pn_address:&str,event_id:u64,
    amount:String,bet_token:u32,
)->Result<MarketOutcome,String> {
    journal.ensure_clear(pn_address)?;
    let quote=get_publication_quote(event_id,pn_address).await?;
    if quote.amount!=amount || quote.bet_token!=bet_token {
        return Err("Залог или валюта изменились. Заново откройте условия публикации.".into());
    }
    let payment=amount.parse::<u128>().map_err(|_|"Неверный залог")?;
    check_market_funds(pn_address,Some(bet_token),payment).await?;
    let request=PublicationRequest{event_id,amount};
    let mut cc_map=std::collections::BTreeMap::new();
    cc_map.insert(token_id_str(bet_token)?.to_string(),
        TokenValue::VarUint(32,num_bigint::BigUint::from(payment)));
    let prepared=prepare_private_action(pubkey_hex,seckey_hex,pn_address,"requestPublication",
        vec![event_id_token(event_id)],cc_map,"estimateRequestPublicationGas",vec![event_id_token(event_id)])?;
    let entry=MarketOperation{message_id:prepared.message_id.clone(),wallet:pn_address.into(),private:true,
        deadline:0,bet_token,expires_at:prepared.expires_at,created_at:now_millis(),outcome:MarketOutcome::Pending,
        bet:None,dispute:None,purchase:None,claim:None,settlement:None,finalization:None,timeout:None,resolution:None,
        cancellation:None,private_result:None,invitation_rejection:None,listing:None,admin:None,publication:Some(request.clone())};
    creation_operations::record_progress(journal,entry,crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_publication(&prepared.message_id,pn_address,&request,bet_token)).await
}

pub async fn propose_private_result(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64, winner: u8,
) -> Result<MarketOutcome, String> {
    send_recorded_private_result(journal,pubkey_hex,seckey_hex,pn_address,event_id,winner,false).await
}

pub async fn confirm_private_result(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64, winner: u8,
) -> Result<MarketOutcome, String> {
    send_recorded_private_result(journal,pubkey_hex,seckey_hex,pn_address,event_id,winner,true).await
}

async fn send_recorded_private_result(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str, event_id: u64, winner: u8, confirm: bool,
) -> Result<MarketOutcome, String> {
    journal.ensure_clear(pn_address)?;
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = pn_address.to_owned();
    let (request, bet_token) = tokio::task::spawn_blocking(move || private_result::from_snapshot(
        event_id,&wallet,winner,confirm,now_millis()/1000,|name,input| {
            run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)
        })).await.map_err(|_| "Private result read interrupted")??;
    let (method,estimate) = if confirm {("confirmPrivateResult","estimateConfirmPrivateResultGas")}
        else {("proposePrivateResult","estimateProposePrivateResultGas")};
    check_market_funds(pn_address,None,0).await?;
    let prepared = prepare_private_action(pubkey_hex,seckey_hex,pn_address,method,
        vec![event_id_token(event_id),Token::new("winner",TokenValue::Uint(AbiUint::new(winner as u128,8)))],
        std::collections::BTreeMap::new(),estimate,vec![event_id_token(event_id)])?;
    let entry = MarketOperation { message_id:prepared.message_id.clone(),wallet:pn_address.into(),private:true,
        deadline:0,bet_token,expires_at:prepared.expires_at,created_at:now_millis(),outcome:MarketOutcome::Pending,
        bet:None,dispute:None,purchase:None,claim:None,settlement:None,finalization:None,timeout:None,resolution:None,
        cancellation:None,private_result:Some(request.clone()),listing:None,admin:None,publication:None,invitation_rejection:None };
    creation_operations::record_progress(journal,entry,crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_private_result(&prepared.message_id,pn_address,&request,bet_token)).await
}

pub async fn dispute_private_result(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str,
    pn_address: &str, event_id: u64,
    reviewed: &DisputeQuote,
) -> Result<String, String> {
    send_recorded_dispute(journal, pubkey_hex, seckey_hex, pn_address, event_id, true, reviewed).await
}

pub async fn get_listing_quote(event_id:u64,bet_id:u64,action:ListingAction,wallet:&str)->Result<ListingQuote,String> {
    let account=fetch_account_boc_mode(PM_ADDRESS,false).await?;
    let wallet=wallet.to_owned();
    tokio::task::spawn_blocking(move || listing::from_snapshot(event_id,bet_id,action,&wallet,now_millis()/1000,|name,input| {
        run_abi_getter_on_account(&account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input)
    })).await.map_err(|_|"Проверка предложения прервана")?
}

pub async fn submit_listing_action(journal:&MarketJournal,pubkey:&str,seckey:&str,wallet:&str,quote:ListingQuote,price:String)->Result<MarketOutcome,String> {
    journal.ensure_clear(wallet)?;
    let amount=price.parse::<u128>().map_err(|_|"Неверная цена")?;
    if amount.to_string()!=price || (quote.action==ListingAction::Cancel)!=(amount==0) {return Err("Неверная цена".into());}
    let fresh=get_listing_quote(quote.event_id,quote.bet_id,quote.action,wallet).await?;
    if fresh!=quote {return Err("Условия предложения изменились. Откройте его заново.".into());}
    let request=ListingRequest{event_id:quote.event_id,bet_id:quote.bet_id,action:quote.action,price,
        fee:quote.fee.clone(),fee_recipient:quote.fee_recipient};
    let mut input=vec![event_id_token(request.event_id),Token::new("betId",TokenValue::Uint(AbiUint::new(request.bet_id as u128,64)))];
    let (method,gas,gas_input)=match request.action {
        ListingAction::Create=>{input.push(Token::new("price",TokenValue::Uint(AbiUint::new(amount,128))));("listBetForSale","estimateListBetForSaleGas",vec![event_id_token(request.event_id)])},
        ListingAction::Edit=>{input.push(Token::new("newPrice",TokenValue::Uint(AbiUint::new(amount,128))));("editListing","estimateEditListingGas",vec![])},
        ListingAction::Cancel=>("cancelListing","estimateCancelListingGas",vec![]),
    };
    let fee=request.fee.parse::<u128>().map_err(|_|"Неверный сбор")?;
    check_market_funds(wallet,Some(quote.bet_token),fee).await?;
    let mut currencies=std::collections::BTreeMap::new();
    if fee>0 {currencies.insert(token_id_str(quote.bet_token)?.to_string(),TokenValue::VarUint(32,num_bigint::BigUint::from(fee)));}
    let prepared=prepare_private_action(pubkey,seckey,wallet,method,input,currencies,gas,gas_input)?;
    let entry=MarketOperation{message_id:prepared.message_id.clone(),wallet:wallet.into(),private:false,
        deadline:0,bet_token:quote.bet_token,expires_at:prepared.expires_at,created_at:now_millis(),outcome:MarketOutcome::Pending,
        bet:None,dispute:None,purchase:None,claim:None,settlement:None,finalization:None,timeout:None,resolution:None,
        cancellation:None,private_result:None,invitation_rejection:None,publication:None,listing:Some(request.clone()),admin:None};
    creation_operations::record_progress(journal,entry,crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_listing(&prepared.message_id,wallet,&request,quote.bet_token)).await
}

#[derive(Debug, Serialize)]
pub struct PurchaseQuote {
    pub event_id: u64, pub bet_id: u64, pub seller: String, pub price: String, pub bet_token: u32,
    pub sale_percent: u8, pub fee_recipient: String,
}

fn purchase_quote_from_tokens(bet_id: u64, wallet: &str, listing: &[Token], position: &[Token], meta: &[Token], config: &[Token], revenue: &[Token], bet_token: u32, now: u64) -> Result<PurchaseQuote, String> {
    token_id_str(bet_token)?;
    let event_id = tok_u64(listing, "eventId")?;
    let seller = tok_address(listing, "seller")?;
    let price = tok_u128(listing, "price")?;
    let private = tok_bool(meta, "isPrivate")?;
    if bet_id == 0 || event_id == 0 || price == 0 || !tok_bool(listing, "active")?
        || tok_u64(position, "eventId")? != event_id || !tok_bool(position, "listed")?
        || tok_bool(position, "claimed")? || tok_u128(position, "askPrice")? != price
        || !creation_receipt::same_address(&tok_address(position, "owner")?, &seller)
        || creation_receipt::same_address(&seller, wallet)
        || tok_u8(meta, "status")? != 1 || now >= tok_u32(meta, "deadline")? as u64
        || creation_receipt::same_address(&tok_address(meta, "creator")?, wallet)
        || (private && creation_receipt::same_address(&tok_address(meta, "opponent")?, wallet)) {
        return Err("Listing is unavailable, changed, expired or cannot be bought by this wallet".into());
    }
    let sale_percent = tok_u8(config, "secondarySalePercent")?;
    if sale_percent > 100 { return Err("Unknown sale commission".into()); }
    let recipient = tok_address(revenue, "revenueAddress")?;
    let fee_recipient = crate::blockchain::to_legacy_address(&recipient);
    if !creation_receipt::same_address(&recipient, &fee_recipient)
        || fee_recipient == format!("0:{}", "0".repeat(64)) {
        return Err("Cannot verify sale commission recipient".into());
    }
    Ok(PurchaseQuote { event_id, bet_id, seller, price: price.to_string(), bet_token, sale_percent, fee_recipient })
}

pub async fn get_purchase_quote(bet_id: u64, wallet: &str) -> Result<PurchaseQuote, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let wallet = wallet.to_owned();
    tokio::task::spawn_blocking(move || {
        let get = |name: &str, input: &[Token]| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input);
        let input = [Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64)))];
        let listing = get("getListing", &input)?;
        let position = get("getPosition", &input)?;
        let event_id = tok_u64(&listing, "eventId")?;
        let meta = get("getEventMeta", &[event_id_token(event_id)])?;
        let config = claims::map_fields(&get("eventConfigs", &[])?, "eventConfigs", event_id)?;
        let revenue = get("revenueAddress", &[])?;
        let token = tok_u32(&get("getEventToken", &[event_id_token(event_id)])?, "value0")?;
        purchase_quote_from_tokens(bet_id, &wallet, &listing, &position, &meta, &config, &revenue, token, now_millis() / 1000)
    }).await.map_err(|_| "Purchase calculation interrupted")?
}

pub async fn buy_listing(
    journal: &MarketJournal, pubkey_hex: &str, seckey_hex: &str, pn_address: &str,
    event_id: u64, bet_id: u64, price_nackl_nano: u128, bet_token: u32, seller: &str,
    sale_percent: u8, fee_recipient: &str,
) -> Result<String, String> {
    journal.ensure_clear(pn_address)?;
    let quote = get_purchase_quote(bet_id, pn_address).await?;
    if quote.event_id != event_id || quote.price != price_nackl_nano.to_string()
        || quote.bet_token != bet_token || !creation_receipt::same_address(seller, &quote.seller)
        || quote.sale_percent != sale_percent
        || !creation_receipt::same_address(fee_recipient, &quote.fee_recipient) {
        return Err("Listing changed. Reopen the purchase and review its price, currency, seller and commission.".into());
    }
    let mut cc_map = std::collections::BTreeMap::new();
    cc_map.insert(token_id_str(bet_token)?.to_string(),
        TokenValue::VarUint(32, num_bigint::BigUint::from(price_nackl_nano)));
    check_market_funds(pn_address,Some(bet_token),price_nackl_nano).await?;
    let prepared = prepare_private_action(pubkey_hex, seckey_hex, pn_address, "buyBet",
        vec![event_id_token(event_id), Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64)))],
        cc_map, "estimateBuyBetGas", vec![event_id_token(event_id)])?;
    let request = PurchaseRequest { event_id, bet_id, seller: quote.seller, price: quote.price,
        sale_percent: Some(quote.sale_percent), fee_recipient: Some(quote.fee_recipient) };
    let entry = MarketOperation { message_id: prepared.message_id.clone(), wallet: pn_address.to_owned(),
        private: false, deadline: 0, bet_token, expires_at: prepared.expires_at, created_at: now_millis(),
        outcome: MarketOutcome::Pending, bet: None, dispute: None, purchase: Some(request.clone()), claim: None, settlement: None, finalization: None, timeout: None, resolution: None, cancellation: None, private_result: None, listing: None, admin: None, publication: None, invitation_rejection: None };
    let (message_id, _) = creation_operations::record_and_confirm(journal, entry,
        crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_purchase(&prepared.message_id, pn_address, &request, bet_token)).await?;
    Ok(message_id)
}

pub const CLEANUP_BLOCKED:&str="Очистка временно недоступна до обновления контракта. Владелец может использовать «Снять с продажи».";

pub async fn estimate_secondary_action_fee(
    _pubkey_hex: &str,
    _pn_address: &str,
    action: &str,
    event_id: u64,
    bet_id: u64,
    price_nackl_nano: u128,
) -> Result<FeeQuote, String> {
    let pm_contract =
        Contract::load(PM_ABI_JSON.as_bytes()).map_err(|e| format!("load PM ABI: {}", e))?;
    let (func_name, tokens, gas_getter, gas_head_tokens, nackl_fee_nano): (
        &str,
        Vec<Token>,
        &str,
        Vec<Token>,
        String,
    ) = match action {
        "secondary_list" => {
            let cfg = get_secondary_config(event_id).await?;
            (
                "listBetForSale",
                vec![
                    event_id_token(event_id),
                    Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64))),
                    Token::new(
                        "price",
                        TokenValue::Uint(AbiUint::new(price_nackl_nano, 128)),
                    ),
                ],
                "estimateListBetForSaleGas",
                vec![event_id_token(event_id)],
                cfg.listing_fee_nano,
            )
        }
        "secondary_edit" => (
            "editListing",
            vec![
                event_id_token(event_id),
                Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64))),
                Token::new(
                    "newPrice",
                    TokenValue::Uint(AbiUint::new(price_nackl_nano, 128)),
                ),
            ],
            "estimateEditListingGas",
            vec![],
            "0".to_string(),
        ),
        "secondary_cancel" => (
            "cancelListing",
            vec![
                event_id_token(event_id),
                Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64))),
            ],
            "estimateCancelListingGas",
            vec![],
            "0".to_string(),
        ),
        "secondary_cleanup" => return Err(CLEANUP_BLOCKED.into()),
        "secondary_buy" => (
            "buyBet",
            vec![
                event_id_token(event_id),
                Token::new("betId", TokenValue::Uint(AbiUint::new(bet_id as u128, 64))),
            ],
            "estimateBuyBetGas",
            vec![event_id_token(event_id)],
            price_nackl_nano.to_string(),
        ),
        other => return Err(format!("Неизвестное действие вторички: {}", other)),
    };
    let payload_builder = pm_contract
        .function(func_name)
        .map_err(|e| format!("{} func: {}", func_name, e))?
        .encode_input(&Default::default(), &tokens, true, None, None)
        .map_err(|e| format!("encode {}: {}", func_name, e))?;
    let payload_cell = payload_builder
        .into_cell()
        .map_err(|e| format!("payload cell: {}", e))?;
    // Превью ДОЛЖНО совпадать с тем, что реально спишется при отправке (см.
    // execute_pm_payload_via_pn) — тот же фикс завышенного живого геттера,
    // см. PM5.md §27.6/§28.5.
    let _ = (gas_getter, gas_head_tokens);
    let vmshell: u128 = 1_000_000; // 0.001 VMSHELL — проверенный минимум
    let shell_fee = estimate_pm_service_fee(0, 0, payload_cell)
        .await
        .unwrap_or(0);
    Ok(FeeQuote {
        vmshell_nano: vmshell.to_string(),
        shell_fee_nano: shell_fee.to_string(),
        nackl_fee_nano,
    })
}

/// Прочитать публичный ключ PM-контракта напрямую из его данных в блокчейне.
/// В TVM-контрактах стандарта ABI 2.x первые 256 бит c4 (persistent data) = ключ владельца.
/// Никакие данные не хранятся локально — каждый раз идём в сеть.
async fn fetch_pm_pubkey() -> Result<String, String> {
    let account = fetch_account_boc(PM_ADDRESS).await?;
    pm_pubkey_from_account(&account)
}

fn pm_pubkey_from_account(account: &tvm_block::Account) -> Result<String, String> {
    let data = account
        .get_data()
        .ok_or("PM контракт не имеет данных (c4)")?;

    let mut data_slice =
        tvm_types::SliceData::load_cell(data).map_err(|e| format!("c4 slice: {}", e))?;

    // sold-компилятор (Ackinacki) хранит pubkey как первые 256 бит c4 напрямую,
    // без флага ABI 2.x. Флаг-бит отсутствует — ключ идёт с первого бита.
    let pubkey_bytes = data_slice
        .get_next_bytes(32)
        .map_err(|e| format!("read pubkey bytes: {}", e))?;

    if pubkey_bytes.iter().all(|b| *b == 0) {
        return Err("PM контракт: публичный ключ не установлен (нулевой)".into());
    }

    Ok(hex::encode(pubkey_bytes))
}

/// Проверить, является ли введённый seckey ключом администратора PM-контракта.
/// Запрашивает публичный ключ из блокчейна (ничего не хранит локально),
/// затем сравнивает с ключом, выведенным из введённого seckey.
/// Возвращает Ok(true) если ключ верный, Err() при ошибке сети, Ok(false) если ключ неверный.
pub async fn verify_admin_key(pm_seckey_hex: &str) -> Result<bool, String> {
    use ed25519_dalek::SigningKey;

    if pm_seckey_hex.len() != 64 {
        return Err("Ключ должен быть 64 hex-символа".into());
    }

    // Выводим pubkey из введённого seckey
    let sec_bytes_vec = hex::decode(pm_seckey_hex).map_err(|e| format!("decode seckey: {}", e))?;
    let sec_arr: [u8; 32] = sec_bytes_vec
        .as_slice()
        .try_into()
        .map_err(|_| "Неверная длина ключа")?;
    let signing_key = SigningKey::from_bytes(&sec_arr);
    let derived_pubkey = hex::encode(signing_key.verifying_key().to_bytes());

    // Читаем pubkey администратора из блокчейна
    let stored_pubkey = fetch_pm_pubkey().await?;

    Ok(derived_pubkey == stored_pubkey)
}

/// Разрешить спорное событие администратором.
/// Вызывается напрямую на PM-контракт с PM-ключами (не через PN.execute).
/// Журнал сохраняется до отправки; успех требует доказательства по своему сообщению.
pub async fn admin_resolve(
    journal: &MarketJournal,
    pm_seckey_hex: &str,
    payload: &AdminResolvePayload,
    reviewed: &AdminResolutionQuote,
) -> Result<MarketOutcome, String> {
    use ed25519_dalek::SigningKey;
    use sha2::{Digest, Sha256};
    journal.ensure_clear(PM_ADDRESS)?;

    // Получаем публичный ключ администратора из приватного
    let sec_bytes_vec =
        hex::decode(pm_seckey_hex).map_err(|e| format!("decode PM seckey: {}", e))?;
    let sec_arr: [u8; 32] = sec_bytes_vec
        .as_slice()
        .try_into()
        .map_err(|_| "PM seckey: неверная длина (нужно 32 байта)")?;
    let signing_key = SigningKey::from_bytes(&sec_arr);
    let pubkey_hex = hex::encode(signing_key.verifying_key().to_bytes());
    let current = get_admin_resolution_quote(payload.event_id).await?;
    admin_resolution::validate_review(&current, reviewed, &pubkey_hex)?;
    admin_resolution::validate_payload(payload, &current)?;

    let input = vec![
        Token::new(
            "eventId",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.event_id),
                size: 64,
            }),
        ),
        Token::new("refundAll", TokenValue::Bool(payload.refund_all)),
        Token::new("returnDeposit", TokenValue::Bool(payload.return_deposit)),
        Token::new(
            "confiscateDeposit",
            TokenValue::Bool(payload.confiscate_deposit),
        ),
        Token::new(
            "publicationFault",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.publication_fault),
                size: 8,
            }),
        ),
        Token::new(
            "skipRatingPenalty",
            TokenValue::Bool(payload.skip_rating_penalty),
        ),
        Token::new(
            "ratingPenalty",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.rating_penalty),
                size: 32,
            }),
        ),
        Token::new("payWinners", TokenValue::Bool(payload.pay_winners)),
        Token::new(
            "winner",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.winner),
                size: 8,
            }),
        ),
        Token::new(
            "tempBanDays",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.temp_ban_days),
                size: 32,
            }),
        ),
        Token::new("emitWarning", TokenValue::Bool(payload.emit_warning)),
        Token::new("permanentBan", TokenValue::Bool(payload.permanent_ban)),
        Token::new("freezePayouts", TokenValue::Bool(payload.freeze_payouts)),
        Token::new("comment", TokenValue::String(payload.comment.clone())),
    ];

    let prepared = crate::blockchain::prepare_external_message(
        PM_ADDRESS, PM_ABI_JSON, "adminResolve", &input, pm_seckey_hex, &pubkey_hex, DAPP_ID)?;
    let request=AdminRequest {event_id:payload.event_id,refund_all:payload.refund_all,pay_winners:payload.pay_winners,
        freeze_payouts:payload.freeze_payouts,winner:payload.winner,reviewed_status:current.status,
        body_hash:prepared.body_hash.clone(),comment_hash:hex::encode(Sha256::digest(payload.comment.as_bytes()))};
    let entry=MarketOperation {message_id:prepared.message_id.clone(),wallet:PM_ADDRESS.into(),private:false,
        deadline:0,bet_token:current.bet_token,expires_at:prepared.expires_at,created_at:now_millis(),outcome:MarketOutcome::Pending,
        bet:None,dispute:None,purchase:None,claim:None,settlement:None,finalization:None,timeout:None,resolution:None,
        cancellation:None,private_result:None,invitation_rejection:None,publication:None,listing:None,admin:Some(request.clone())};
    creation_operations::record_progress(journal,entry,crate::blockchain::send_prepared_message(&prepared),
        creation_receipt::wait_for_admin(&prepared.message_id,&request)).await
}

pub async fn get_admin_resolution_quote(event_id: u64) -> Result<AdminResolutionQuote, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    let pubkey = pm_pubkey_from_account(&account)?;
    tokio::task::spawn_blocking(move || admin_resolution::quote_from_snapshot(event_id, pubkey, now_millis() / 1000,
        |name, input| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input)))
        .await.map_err(|_| "Чтение условий решения прервано")?
}

/// Получить страницу спорных событий (по 20 событий на страницу, page начинается с 0).
/// Сканируем по 20 ID за раз от новых к старым, фильтруем спорные.
/// page=0 → последние 20 событий; page=1 → предыдущие 20 и т.д.
pub async fn get_disputed_events(page: u32) -> Result<Vec<EventData>, String> {
    Ok(get_disputed_events_page(page).await?.events)
}

#[derive(Debug, Serialize)]
pub struct DisputedEventsPage { pub events: Vec<EventData>, pub page: u32, pub has_more: bool }

pub async fn get_disputed_events_page(page: u32) -> Result<DisputedEventsPage, String> {
    let account = fetch_account_boc_mode(PM_ADDRESS, false).await?;
    tokio::task::spawn_blocking(move || {
        let mut get = |name: &str, input: &[Token]| run_abi_getter_on_account(&account, PM_ADDRESS, PM_ABI_JSON, PM_ABI_DECODE_JSON, name, input);
        let total = tok_u64(&get("getTotalEvents", &[])?,"value0")?;
        let next = total.checked_add(1).ok_or("Invalid event count")?;
        let Some((range,_)) = admin_resolution::dispute_scan_range(next,page) else {
            return Ok(DisputedEventsPage {events:vec![],page,has_more:false});
        };
        let before = range.end;
        let result = catalog::snapshot_page(Some(before),20,catalog::PageScope::Disputed,&mut get)?;
        Ok(DisputedEventsPage {events:result.events,page,has_more:result.has_more})
    }).await.map_err(|_| "Dispute page read interrupted")?
}

/// Получить событие по ID (для форс-действия администратора на любом этапе).
pub async fn get_event_admin(event_id: u64) -> Result<EventData, String> {
    get_event(event_id).await
}

#[cfg(test)]
mod config_param_tests {
    use super::*;

    #[test]
    fn event_currency_must_be_present_and_supported() {
        assert!(event_token_from_getter(&[]).is_err());
        for id in [TOKEN_NACKL, TOKEN_SHELL, TOKEN_USDC] {
            let tokens = vec![Token::new("value0", TokenValue::Uint(AbiUint::new(id as u128, 32)))];
            assert_eq!(event_token_from_getter(&tokens).unwrap(), id);
        }
        let unknown = vec![Token::new("value0", TokenValue::Uint(AbiUint::new(99, 32)))];
        assert!(event_token_from_getter(&unknown).is_err());
        let malformed = vec![Token::new("value0", TokenValue::String("3".into()))];
        assert!(event_token_from_getter(&malformed).is_err());
    }

    /// Параметр 25 должен собираться и попадать в c7 — без него любая оценка
    /// газа в приложении падает (см. network_config_params_cell).
    #[test]
    fn builds_network_config_params_cell() {
        let cell = network_config_params_cell();
        assert!(cell.is_some(), "config params cell должен собираться");
    }

    /// Сетевая проверка: геттер оценки газа должен реально отработать через
    /// локальный мини-TVM (раньше падал на require(cfgOpt.hasValue())).
    /// Запуск: cargo test --lib estimate_gas_getter_works_on_mainnet -- --ignored --nocapture
    #[ignore = "read-only mainnet gas estimate; run explicitly"]
    #[tokio::test]
    async fn estimate_gas_getter_works_on_mainnet() {
        // Resolve the test wallet in the current DApp instead of relying on
        // a historical hardcoded Jon address.
        // This is an unsigned getter, with no secret or transaction submission.
        let test_pn = resolve_wallet_name("Test13").await.expect("Test13 должен быть зарегистрирован в текущем PM5");
        let one = crate::blockchain::estimate_pn_batch_transfer_gas(&test_pn, 1)
            .await
            .expect("оценка на 1 получателя должна считаться");
        let two = crate::blockchain::estimate_pn_batch_transfer_gas(&test_pn, 2)
            .await
            .expect("оценка на 2 получателей должна считаться");
        println!("estimateBatchTransferGas(1) = {} нано VMSHELL", one);
        println!("estimateBatchTransferGas(2) = {} нано VMSHELL", two);
        assert!(
            one > 0 && two > one,
            "оценка должна расти с числом получателей"
        );
    }
}

#[cfg(test)]
mod invitation_quote_tests {
    use super::*;
    fn uint(name: &str, value: u128, bits: usize) -> Token { Token::new(name, TokenValue::Uint(AbiUint::new(value, bits))) }
    #[test]
    fn purchase_quote_checks_owner_price_currency_deadline_and_roles_without_defaults() {
        let wallet = format!("0:{}", "1".repeat(64));
        let listing = vec![uint("eventId",73,64), make_addr_token("seller",PM_ADDRESS).unwrap(), uint("price",9007199254740993,128), Token::new("active",TokenValue::Bool(true))];
        let position = vec![uint("eventId",73,64), make_addr_token("owner",PM_ADDRESS).unwrap(), uint("askPrice",9007199254740993,128),
            Token::new("listed",TokenValue::Bool(true)), Token::new("claimed",TokenValue::Bool(false))];
        let meta = vec![uint("status",1,8),uint("deadline",2000,32),Token::new("isPrivate",TokenValue::Bool(false)), make_addr_token("creator",PM_ADDRESS).unwrap(),make_addr_token("opponent",&wallet).unwrap()];
        let config = vec![uint("secondarySalePercent",2,8)];
        let revenue = vec![make_addr_token("revenueAddress", &format!("0:{}", "3".repeat(64))).unwrap()];
        let check = |l: &[Token], p: &[Token], m: &[Token], token, now| purchase_quote_from_tokens(321,&wallet,l,p,m,&config,&revenue,token,now);
        let quote = check(&listing,&position,&meta,3,1999).unwrap();
        assert_eq!(quote.price,"9007199254740993");
        assert_eq!(quote.sale_percent,2);
        assert_eq!(quote.fee_recipient,format!("0:{}", "3".repeat(64)));
        assert!(check(&listing,&position,&meta,0,1999).is_err());
        assert!(check(&listing,&position,&meta,3,2000).is_err());
        for source in ["listing","position","meta"] {
            let original = match source {"listing"=>&listing,"position"=>&position,_=>&meta};
            for i in 0..original.len() {
                if source == "meta" && original[i].name == "opponent" {continue;}
                let mut incomplete = original.clone(); incomplete.remove(i);
                assert!(check(if source=="listing" {&incomplete} else {&listing}, if source=="position" {&incomplete} else {&position}, if source=="meta" {&incomplete} else {&meta},3,1999).is_err());
            }
        }
        let mut private = meta.clone(); private[2] = Token::new("isPrivate",TokenValue::Bool(true));
        assert!(check(&listing,&position,&private,3,1999).is_err());
        let mut creator = meta.clone(); creator[3] = make_addr_token("creator",&wallet).unwrap();
        assert!(check(&listing,&position,&creator,3,1999).is_err());
        let mut changed = position.clone(); changed[2] = uint("askPrice",1,128);
        assert!(check(&listing,&changed,&meta,3,1999).is_err());
        changed = position.clone(); changed[1] = make_addr_token("owner",&wallet).unwrap();
        assert!(check(&listing,&changed,&meta,3,1999).is_err());
        assert!(purchase_quote_from_tokens(321,&wallet,&listing,&position,&meta,&[],&revenue,3,1999).is_err());
        assert!(purchase_quote_from_tokens(321,&wallet,&listing,&position,&meta,&config,&[],3,1999).is_err());
        assert!(purchase_quote_from_tokens(321,&wallet,&listing,&position,&meta,&[uint("secondarySalePercent",101,8)],&revenue,3,1999).is_err());
    }
    #[tokio::test]
    async fn unsafe_cleanup_fee_quote_is_blocked_without_account_reads() {
        assert_eq!(estimate_secondary_action_fee("", "", "secondary_cleanup", 0, 0, 0).await.unwrap_err(), CLEANUP_BLOCKED);
    }

}

#[path = "market_exchange_admin.rs"]
mod exchange_admin;
pub use exchange_admin::{ExchangeAdminRequest,ExchangeAdminQuote,ExchangeAdminOperation,ExchangeAdminOutcome,ExchangeAdminState,ExchangeAdminExecution};
pub async fn get_exchange_admin_quote(request:&ExchangeAdminRequest)->Result<ExchangeAdminQuote,String>{exchange_admin::quote(request).await}
pub async fn execute_exchange_admin(journal:&MarketJournal,key:&str,reviewed:&ExchangeAdminQuote)->Result<ExchangeAdminExecution,String>{exchange_admin::execute(journal,key,reviewed).await}
pub async fn recheck_exchange_admin(journal:&MarketJournal)->Result<ExchangeAdminState,String>{exchange_admin::recheck(journal).await}

#[cfg(test)]
mod account_boc_response_tests {
    use super::*;
    #[test]
    fn account_state_requires_valid_binary_data_and_exact_destination() {
        use tvm_block::{MsgAddressInt,Serializable};
        use std::str::FromStr;
        use base64::{engine::general_purpose::STANDARD,Engine};
        let id="a".repeat(64);
        let address=MsgAddressInt::from_str(&format!("0:{id}")).unwrap();
        let account=Account::with_address_and_ballance(&address,&tvm_block::CurrencyCollection::with_grams(12));
        let bytes=tvm_types::write_boc(&account.serialize().unwrap()).unwrap();
        let response=serde_json::json!({"data":{"blockchain":{"account":{"info":{"boc":STANDARD.encode(&bytes)}}}}});
        let (parsed,saved)=account_boc_from_response(&response,&id).unwrap();
        assert_eq!(saved,bytes);assert_eq!(parsed.get_addr(),account.get_addr());
        assert!(account_boc_from_response(&response,&id.to_ascii_uppercase()).is_ok());
        assert!(account_boc_from_response(&response,&"b".repeat(64)).is_err());
        for bad in [serde_json::json!({}),serde_json::json!({"data":{"blockchain":{"account":{"info":{"boc":"%%%"}}}}}),serde_json::json!({"data":{"blockchain":{"account":{"info":{"boc":STANDARD.encode([1,2,3])}}}}})]{assert!(account_boc_from_response(&bad,&id).is_err());}
    }
}

pub(crate) fn archive_position(account:&Account,bet_id:u64)->Result<PositionData,String>{
 trade_read::history_position(bet_id,|name,input|run_abi_getter_on_account(account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,name,input))
}

pub(crate) fn archive_wallets(account:&Account)->Result<Vec<String>,String>{
 let tokens=run_abi_getter_on_account(account,PM_ADDRESS,PM_ABI_JSON,PM_ABI_DECODE_JSON,"walletNamesByAddress",&[])?;
 let value=tokens.iter().find(|t|t.name=="walletNamesByAddress").ok_or("ARCHIVE_REGISTRY")?;
 let TokenValue::Map(_,_,map)=&value.value else{return Err("ARCHIVE_REGISTRY".into())};
 if map.len()>100000{return Err("ARCHIVE_REGISTRY".into());}
 map.iter().map(|(address,name)|if matches!(name,TokenValue::String(n) if !n.is_empty()){Ok(address.clone())}else{Err("ARCHIVE_REGISTRY".into())}).collect()
}

pub(crate) fn archive_admin_key(account:&Account)->Result<String,String>{pm_pubkey_from_account(account)}
