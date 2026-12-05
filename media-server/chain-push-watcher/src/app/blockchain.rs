// blockchain.rs — Работа с блокчейном Ackinacki
//
// Шаг 3: deploy_note — проверка существующего PrivateNote; новая активация закрыта
// Шаг 4: get_account_balances — VMSHELL + ECC (NACKL/SHELL/USDC)

use crate::market::run_abi_getter_generic;
use ed25519_dalek::{Signer, SigningKey};
use num_traits::ToPrimitive;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tvm_abi::{Contract, Function, Token, TokenValue, Uint as AbiUint};
use tvm_block::{
    Account, Deserializable, ExternalInboundMessageHeader, Message, MsgAddress, MsgAddressExt,
    MsgAddressInt, Serializable, StateInit,
};
use tvm_types::{read_single_root_boc, write_boc, SliceData};
use zeroize::Zeroize;

#[path = "wallet_overview.rs"]
mod wallet_overview;
#[path = "wallet_activation.rs"]
mod wallet_activation;
pub use wallet_activation::notification_identity as notification_wallet_identity;
pub use wallet_overview::WalletOverview;
pub async fn get_owned_wallet_overview(address:&str, public_key:&str, wallet_name:Option<&str>)->Result<WalletOverview,String>{wallet_activation::read_owned(address,public_key,wallet_name).await}
pub async fn get_wallet_overview(address:&str)->Result<WalletOverview,String>{wallet_overview::get(address).await}
#[path = "wallet_transfer.rs"]
pub mod wallet_transfer;
#[path = "wallet_upgrade.rs"]
pub mod wallet_upgrade;
#[path = "wallet_transfer_receipt.rs"]
pub(crate) mod wallet_transfer_receipt;
#[path = "operation_history.rs"]
pub(crate) mod operation_history;
#[path = "exchange_receipt.rs"]
pub(crate) mod exchange_receipt;
#[path = "receipt_network.rs"]
pub(crate) mod receipt_network;
#[path = "wallet_history.rs"]
pub mod wallet_history;

// ── Mainnet константы ────────────────────────────────────────────────────────

// PM5 v2 — задеплоен 31.07.2026 взамен необратимо сломанного прежнего PM5
// (0:365d4db7... — сломан голым upgradeCode при добавлении переменной
// состояния без onCodeUpgrade). Сразу со Шагом 3 мультитокена (betToken,
// eventToken) и резервным слотом extSlots. Подробности — PM5.md §24,
// New_datafiles.md, Old_datafilesPM5.md (история прежнего PM5).
pub const PM_ADDRESS: &str = "0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8";

/// DAPP ID для поля dapp_id в /v2/messages (SDK 3.0: без 0x)
pub const DAPP_ID: &str = "815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8";

pub const MAINNET_URL: &str = "https://mainnet.ackinacki.org";

/// Один BOC повторно отправляется при временном переполнении очереди. Его
/// срок жизни больше максимального окна повторов, иначе поздняя попытка будет
/// принята HTTP-шлюзом, но отвергнута контрактом как просроченная.
pub(crate) const EXTERNAL_MESSAGE_TTL_SECS: u32 = 180;


// Compatibility alias for native readers pending their own rebuild; no second host.
pub(crate) const MAINNET_FALLBACK_URL: &str = MAINNET_URL;

/// Адрес Мультисига (кошелёк платформы — получает 2% от выигрышей через claimWinnings)
pub const MULTISIG_ADDRESS: &str =
    "0:f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782";

/// DappConfig текущего DAPP PM5 v2. Хранит SHELL-кредит, из которого сеть выдаёт VMSHELL контрактам DAPP.
pub const DAPP_CONFIG_ADDRESS: &str =
    "0:fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e";

/// Короткий срез состояния блокчейна для главного экрана.
/// `tps` — среднее по последним блокам в `tps_window_sec`, а не заявленная
/// максимальная пропускная способность сети.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct NetworkStatus {
    pub seq_no: u64,
    pub gen_utime: u64,
    pub block_age_sec: u64,
    pub tps: f64,
    pub tps_window_sec: u64,
}

#[derive(Debug)]
struct NetworkBlock {
    seq_no: u64,
    gen_utime: u64,
    tr_count: u64,
}

// ── Contract assets (встроены в бинарь) ─────────────────────────────────────
// Legacy creation code retained for existing wallet identities and signed proofs.
const PN_TVC: &[u8] = include_bytes!("../../assets/PrivateNoteV3.tvc");
// Current code is used both for new wallets and upgrades; legacy identities stay valid.
const PN_RESOURCE_TVC: &[u8] = include_bytes!("../../assets/PrivateNoteV3-resource.tvc");
pub(crate) const PN_ABI_JSON: &str = include_str!("../../assets/PrivateNoteV3.abi.json");
pub(crate) const PM_ABI_JSON: &str = include_str!("../../assets/PredictionMarketV5.abi.json");
pub(crate) const MSIG_ABI_JSON: &str =
    include_str!("../../assets/UpdateCustodianMultisigWallet.abi.json");
/// ABI системного контракта DappConfig — держит SHELL-кредит, из которого сеть
/// выдаёт VMSHELL контрактам DAPP (getTokens()/gosh.mintshell). 07.08.2026:
/// нужен геттеру резерва в админке — раньше карточка DappConfig показывала
/// только currency-map баланс (NACKL/SHELL/USDC/VMSHELL самого аккаунта), а
/// не этот внутренний кредит, из-за чего реальный резерв (~79 SHELL) нигде
/// не был виден — на экране всегда стоял 0.0000 SHELL.
pub(crate) const DAPP_CONFIG_ABI_JSON: &str = include_str!("../../assets/DappConfig.abi.json");

/// ⚠️ 02.08.2026: ЭТОТ файл должен оставаться на "version": "2.4" (совпадает с
/// PM_ABI_JSON) — НЕ трогать по аналогии с GroupChat/PrivateMessageV2/
/// ExchangeVault5, у которых decode-ABI намеренно на "2.1" из-за бага
/// check_layout в tvm_abi (max_bit_size вместо реального размера поля).
/// Для PredictionMarketV5 этот баг не проявляется, а сама смена на "2.1"
/// (сделанная в прошлой сессии по ошибочной аналогии) ломает decode_output
/// у getEventMeta ("Wrong data layout") — маркет переставал показывать
/// события вообще, без единой ошибки на экране. Подтверждено прямым
/// диагностическим прогоном 8 разных геттеров на "2.4" — все декодируются
/// верно. Разбор — new_apk_plan_21.5.26.md §36, New_datafiles.md.
pub(crate) const PM_ABI_DECODE_JSON: &str =
    include_str!("../../assets/PredictionMarketV5_decode.abi.json");

// ── Утилиты адресов (SDK 3.0) ─────────────────────────────────────────────────

/// Конвертировать внутренний формат "0:hex" в SDK 3.0 формат "dapp_id::account_id".
/// Используется для адресов, показываемых пользователю или возвращаемых в API.
pub fn to_sdk3_address(address_0x: &str) -> String {
    let account_id = address_0x.trim_start_matches("0:");
    format!("{}::{}", DAPP_ID, account_id)
}

/// Привести адрес к обычному пользовательскому формату "0:hex".
/// Нужен для экранов пополнения, копирования адреса и внешних переводов.
pub fn to_legacy_address(address: &str) -> String {
    let account_id = extract_account_id(address);
    format!("0:{}", account_id)
}

// Адреса в сообщениях GraphQL — необязательные: у системной операции одна из
// сторон может отсутствовать. Нельзя прогонять пустую строку через
// to_legacy_address(), иначе на экран попадёт несуществующий адрес "0:".
fn is_valid_account_id(account_id: &str) -> bool {
    account_id.len() == 64 && account_id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn message_legacy_address(address: &str) -> Option<String> {
    let account_id = extract_account_id(address);
    is_valid_account_id(&account_id).then(|| format!("0:{}", account_id))
}

// `aaaa…aaaa` приходит в сообщениях сети как технический отправитель, но не
// является развёрнутым пользовательским аккаунтом текущего DAPP. Его нельзя
// выдавать за адрес человека и предлагать копировать пользователю.
fn is_system_message_account(address: &str) -> bool {
    let account_id = extract_account_id(address);
    is_valid_account_id(&account_id) && account_id.bytes().all(|byte| byte == b'a')
}

// Для отображения не теряем dapp_id настоящего SDK-адреса. Раньше адрес
// другой DAPP превращался в адрес текущего DAPP, потому что UI добавлял
// собственный DAPP_ID после отброса первой части строки.
fn message_display_address(address: &str) -> Option<String> {
    let raw = address.trim();
    if raw.is_empty() || is_system_message_account(raw) {
        return None;
    }
    if let Some((dapp_id, account_id)) = raw.split_once("::") {
        if is_valid_account_id(dapp_id) && is_valid_account_id(account_id) {
            return Some(format!("{}::{}", dapp_id, account_id));
        }
        return None;
    }
    message_legacy_address(raw).map(|legacy| to_sdk3_address(&legacy))
}

/// Извлечь account_id (64 hex, без префикса) из адреса в формате "0:hex" или "dapp::hex".
pub fn extract_account_id(address: &str) -> String {
    if let Some(idx) = address.find("::") {
        address[idx + 2..].to_string()
    } else {
        address.trim_start_matches("0:").to_string()
    }
}

fn validate_sdk3_id(name: &str, value: &str) -> Result<(), String> {
    if value.len() != 64 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err(format!(
            "{} должен содержать ровно 64 hex-символа без префикса",
            name
        ));
    }
    Ok(())
}

fn tok_u128(tokens: &[Token], name: &str) -> Result<u128, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("Поле '{}' не найдено", name))
        .and_then(|t| match &t.value {
            TokenValue::Uint(n) => n
                .number
                .to_u128()
                .ok_or_else(|| format!("'{}': переполнение u128", name)),
            other => Err(format!("'{}': ожидался Uint, получен {:?}", name, other)),
        })
}

pub(crate) async fn estimate_pn_execute_gas(
    pn_address: &str,
    payload: tvm_types::Cell,
) -> Result<u128, String> {
    let tokens = run_abi_getter_generic(
        pn_address,
        PN_ABI_JSON,
        PN_ABI_JSON,
        "estimateExecuteGas",
        &[Token::new("payload", TokenValue::Cell(payload))],
    )
    .await?;
    tok_u128(&tokens, "value0")
}

pub(crate) async fn estimate_pn_withdraw_gas(pn_address: &str) -> Result<u128, String> {
    let tokens = run_abi_getter_generic(
        pn_address,
        PN_ABI_JSON,
        PN_ABI_JSON,
        "estimateWithdrawGas",
        &[],
    )
    .await?;
    tok_u128(&tokens, "value0")
}

pub(crate) async fn estimate_pn_batch_transfer_gas(
    pn_address: &str,
    recipient_count: u16,
) -> Result<u128, String> {
    let tokens = run_abi_getter_generic(
        pn_address,
        PN_ABI_JSON,
        PN_ABI_JSON,
        "estimateBatchTransferGas",
        &[Token::new(
            "recipientCount",
            TokenValue::Uint(AbiUint::new(recipient_count as u128, 16)),
        )],
    )
    .await?;
    tok_u128(&tokens, "value0")
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct TransferFeeQuote {
    pub vmshell_nano: String,
}

// ── Вычисление адреса PrivateNote ────────────────────────────────────────────

/// Имя кошелька по умолчанию для старых экранов, которые ещё не передают wallet name явно.
/// Пользовательский UI постепенно заменит это поле на явный ввод имени.
pub fn default_wallet_name(pubkey_hex: &str) -> String {
    let short = pubkey_hex.get(0..15).unwrap_or(pubkey_hex);
    format!("w{}", short)
}

pub(crate) fn wallet_name_hash(wallet_name: &str) -> Result<num_bigint::BigUint, String> {
    if wallet_name.len() < 3 || wallet_name.len() > 20 {
        return Err("Имя кошелька должно быть от 3 до 20 символов".into());
    }
    if !wallet_name
        .chars()
        .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-')
    {
        return Err("Имя кошелька: только латинские буквы, цифры, _ и -".into());
    }
    Ok(num_bigint::BigUint::from_bytes_be(
        Sha256::digest(wallet_name.as_bytes()).as_slice(),
    ))
}

// New creation code and legacy identity are explicit; in-place upgrades preserve addresses.
fn pn_bundled_code_cell() -> Result<tvm_types::Cell, String> { pn_code_cell(PN_TVC) }
pub(crate) fn pn_upgrade_code_cell() -> Result<tvm_types::Cell, String> { pn_code_cell(PN_RESOURCE_TVC) }
fn pn_code_cell(tvc: &[u8]) -> Result<tvm_types::Cell, String> {
    let tvc_cell = read_single_root_boc(tvc).map_err(|e| format!("Ошибка чтения TVC: {}", e))?;
    let mut si = StateInit::default();
    si.read_from(&mut SliceData::load_cell(tvc_cell).map_err(|e| format!("SliceData: {}", e))?)
        .map_err(|e| format!("Декодирование StateInit: {}", e))?;
    si.code
        .ok_or_else(|| "TVC не содержит code cell".to_string())
}

/// Immutable factory identity used for name/address derivation and registration.
pub(crate) fn pn_bundled_code_hash() -> Result<String, String> {
    let code = pn_bundled_code_cell()?;
    Ok(hex::encode(code.repr_hash().as_slice()))
}

pub(crate) fn pn_upgrade_code_hash() -> Result<String, String> {
    Ok(hex::encode(pn_upgrade_code_cell()?.repr_hash().as_slice()))
}
/// The current creation template; never infer runtime age from codeVersion.
pub(crate) fn pn_creation_code_hash() -> Result<String, String> { pn_upgrade_code_hash() }
fn pn_identity_code(hash: &str) -> Result<tvm_types::Cell, String> {
    for code in [pn_bundled_code_cell()?, pn_upgrade_code_cell()?] {
        if hex::encode(code.repr_hash().as_slice()) == hash { return Ok(code); }
    }
    Err("WALLET_ACTIVATION_IDENTITY".into())
}
pub(crate) fn pn_identity_code_hash(public_key: &str, name: &str, address: &str) -> Result<String, String> {
    let address=wallet_transfer::wallet_address(address)?;
    for hash in [pn_bundled_code_hash()?, pn_creation_code_hash()?] {
        if compute_note_address_with_code(public_key,name,&hash)?.0 == address { return Ok(hash); }
    }
    Err("WALLET_ACTIVATION_IDENTITY".into())
}

pub(crate) fn supported_wallet_runtime(hash: &tvm_types::UInt256) -> bool {
    [pn_bundled_code_cell(), pn_upgrade_code_cell()].into_iter().any(|code| code.is_ok_and(|code| code.repr_hash() == *hash))
}

/// Обновить код уже существующего кошелька PrivateNoteV3 на месте
/// (вызывает PN.upgradeCode(newcode), подписано ключом владельца кошелька).
/// Адрес, баланс и токены кошелька при этом сохраняются — меняется только код.
pub async fn upgrade_wallet_code(
    pn_address: &str,
    pubkey_hex: &str,
    seckey_hex: &str,
) -> Result<String, String> {
    let code = pn_upgrade_code_cell()?;
    let input = vec![Token::new("newcode", TokenValue::Cell(code))];
    send_external_message(
        pn_address,
        PN_ABI_JSON,
        "upgradeCode",
        &input,
        seckey_hex,
        pubkey_hex,
        DAPP_ID,
    )
    .await
}

/// Вычислить реальный адрес PrivateNote из pubkey пользователя.
/// Возвращает (address "0:hex", stateInit в base64 для деплоя).
pub fn compute_note_address(pubkey_hex: &str) -> Result<(String, String), String> {
    compute_note_address_with_name(pubkey_hex, &default_wallet_name(pubkey_hex))
}

/// Вычислить адрес PN3 с конкретным неизменяемым wallet name.
pub fn compute_note_address_with_name(
    pubkey_hex: &str,
    wallet_name: &str,
) -> Result<(String, String), String> {
    compute_note_address_with_code(pubkey_hex, wallet_name, &pn_creation_code_hash()?)
}
/// Derive an identity only from one of the two approved creation templates.
pub(crate) fn compute_note_address_with_code(
    pubkey_hex: &str, wallet_name: &str, code_hash: &str,
) -> Result<(String, String), String> {
    let code = pn_identity_code(code_hash)?;

    // Data cell с init-полями PN3: _pubkey + _ownerPubkey + _walletNameHash
    let pubkey_bytes =
        hex::decode(pubkey_hex).map_err(|e| format!("Невалидный pubkey hex: {}", e))?;
    if pubkey_bytes.len() != 32 {
        return Err(format!(
            "Pubkey: ожидается 32 байта, получено {}",
            pubkey_bytes.len()
        ));
    }
    let pubkey_biguint = num_bigint::BigUint::from_bytes_be(&pubkey_bytes);
    let pubkey_u256 = tvm_abi::Uint {
        number: pubkey_biguint,
        size: 256,
    };

    let contract =
        Contract::load(PN_ABI_JSON.as_bytes()).map_err(|e| format!("Загрузка PN ABI: {}", e))?;

    let mut init_fields = HashMap::new();
    init_fields.insert("_pubkey".to_string(), TokenValue::Uint(pubkey_u256.clone()));
    init_fields.insert("_ownerPubkey".to_string(), TokenValue::Uint(pubkey_u256));
    init_fields.insert(
        "_walletNameHash".to_string(),
        TokenValue::Uint(tvm_abi::Uint {
            number: wallet_name_hash(wallet_name)?,
            size: 256,
        }),
    );

    let data_cell = contract
        .encode_storage_fields(init_fields)
        .map_err(|e| format!("encode_storage_fields: {}", e))?
        .into_cell()
        .map_err(|e| format!("data into_cell: {}", e))?;

    // Собираем StateInit с code + data
    let mut new_si = StateInit::default();
    new_si.set_code(code);
    new_si.set_data(data_cell);

    let si_cell = new_si
        .serialize()
        .map_err(|e| format!("Сериализация StateInit: {}", e))?;
    let si_boc = write_boc(&si_cell).map_err(|e| format!("write_boc: {}", e))?;

    // Адрес = repr_hash StateInit cell
    let address = format!("0:{}", hex::encode(si_cell.repr_hash().as_slice()));
    let si_base64 = b64_encode(&si_boc);

    Ok((address, si_base64))
}

// ── Построение и отправка внешнего сообщения ─────────────────────────────────

/// Собрать, подписать и отправить внешнее сообщение к контракту.
/// Возвращает result от /v2/messages (tx id или "sent").
pub(crate) async fn send_external_message(
    contract_address: &str,
    abi_json: &str,
    function_name: &str,
    input: &[Token],
    secret_hex: &str,
    public_hex: &str,
    dapp_id: &str,
) -> Result<String, String> {
    let prepared = prepare_external_message(contract_address, abi_json, function_name,
        input, secret_hex, public_hex, dapp_id)?;
    send_prepared_message(&prepared).await
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct PreparedExternalMessage {
    pub body_hash: String,
    pub message_id: String,
    pub expires_at: u32,
    pub(crate) body: String,
    pub(crate) dapp_id: String,
    pub(crate) account_id: String,
}

#[cfg(test)]
impl PreparedExternalMessage {
    pub(crate) fn body_boc(&self) -> &str { &self.body }
}

pub(crate) async fn send_prepared_message(message: &PreparedExternalMessage) -> Result<String, String> {
    crate::operation_scope::checkpoint()?;
    send_boc_rest(&message.message_id, &message.body, &message.dapp_id,
        &message.account_id, message.expires_at).await
}

pub(crate) fn prepare_external_message(
    contract_address: &str,
    abi_json: &str,
    function_name: &str,
    input: &[Token],
    secret_hex: &str,
    public_hex: &str,
    dapp_id: &str,
) -> Result<PreparedExternalMessage, String> {
    prepare_external_message_with_ttl(contract_address,abi_json,function_name,input,secret_hex,public_hex,dapp_id,EXTERNAL_MESSAGE_TTL_SECS)
}

pub(crate) fn prepare_external_message_with_ttl(
    contract_address: &str, abi_json: &str, function_name: &str, input: &[Token],
    secret_hex: &str, public_hex: &str, dapp_id: &str, ttl: u32,
) -> Result<PreparedExternalMessage, String> {
    if !(30..=EXTERNAL_MESSAGE_TTL_SECS).contains(&ttl) {return Err("Invalid message lifetime".into());}
    crate::operation_scope::checkpoint()?;
    let contract = Contract::load(abi_json.as_bytes()).map_err(|e| format!("load ABI: {}", e))?;
    let func: &Function = contract
        .function(function_name)
        .map_err(|e| format!("function '{}': {}", function_name, e))?;

    // ABI header: pubkey, time (ms), expire (sec)
    let now_ms = now_millis();
    let expire_sec = (now_ms / 1000 + u64::from(ttl)) as u32;

    let pub_bytes: [u8; 32] = hex::decode(public_hex)
        .map_err(|e| format!("decode pubkey: {}", e))?
        .try_into()
        .map_err(|_| "pubkey wrong len")?;

    let _verifying_key = ed25519_dalek::VerifyingKey::from_bytes(&pub_bytes)
        .map_err(|e| format!("VerifyingKey: {}", e))?;

    let mut header: HashMap<String, TokenValue> = HashMap::new();
    header.insert("pubkey".to_string(), TokenValue::PublicKey(Some(pub_bytes)));
    header.insert("time".to_string(), TokenValue::Time(now_ms));
    header.insert("expire".to_string(), TokenValue::Expire(expire_sec));

    let dst_addr = contract_address
        .parse::<MsgAddressInt>()
        .map_err(|e| format!("parse address: {}", e))?;

    // Создаём неподписанный call: (builder с местом для подписи, hash)
    let (body_builder, hash_to_sign) = func
        .create_unsigned_call(&header, input, false, true, Some(dst_addr.clone()))
        .map_err(|e| format!("create_unsigned_call: {}", e))?;

    // Подписываем hash приватным ключом
    let mut sec_bytes_vec = zeroize::Zeroizing::new(hex::decode(secret_hex).map_err(|e| format!("decode secret: {}", e))?);
    let sec_bytes: zeroize::Zeroizing<[u8; 32]> = zeroize::Zeroizing::new(sec_bytes_vec
        .as_slice()
        .try_into()
        .map_err(|_| "secret key wrong len")?);
    let signing_key = SigningKey::from_bytes(&sec_bytes);
    sec_bytes_vec.zeroize();

    crate::operation_scope::checkpoint()?;
    let signature = signing_key.sign(&hash_to_sign);
    let sig_bytes = signature.to_bytes(); // [u8; 64]

    // Вставляем подпись в builder
    let signed_builder = Function::fill_sign(
        &func.abi_version,
        Some(&sig_bytes),
        Some(&pub_bytes),
        body_builder,
    )
    .map_err(|e| format!("fill_sign: {}", e))?;

    let body_cell = signed_builder
        .into_cell()
        .map_err(|e| format!("body into_cell: {}", e))?;

    // External inbound message
    let mut msg = Message::with_ext_in_header(ExternalInboundMessageHeader {
        src: MsgAddressExt::AddrNone,
        dst: dst_addr,
        import_fee: Default::default(),
    });
    let body_hash = hex::encode(body_cell.repr_hash().as_slice());
    msg.set_body(SliceData::load_cell(body_cell).map_err(|e| format!("body SliceData: {}", e))?);

    let msg_cell = msg
        .serialize()
        .map_err(|e| format!("msg serialize: {}", e))?;
    let msg_boc = write_boc(&msg_cell).map_err(|e| format!("msg write_boc: {}", e))?;
    let msg_b64 = b64_encode(&msg_boc);
    let msg_id = hex::encode(msg_cell.repr_hash().as_slice());

    // account_id = адрес без "0:" префикса (требование node 0.16.3+)
    let account_id = extract_account_id(contract_address);

    Ok(PreparedExternalMessage { body_hash, message_id: msg_id, body: msg_b64,
        dapp_id: dapp_id.to_owned(), account_id, expires_at: expire_sec })
}

// ── Шаг 3: Деплой PrivateNote ─────────────────────────────────────────────────

/// Existing accounts can be recovered without platform credentials.
/// New activation remains disabled until a least-privilege registrar is deployed.
pub async fn deploy_note(pubkey_hex: &str, wallet_name: Option<&str>) -> Result<String, String> {
    let wallet_name = wallet_name.map(str::trim).filter(|name| !name.is_empty())
        .map(str::to_owned).unwrap_or_else(|| default_wallet_name(pubkey_hex));
    let (address, _) = compute_note_address_with_name(pubkey_hex, &wallet_name)?;
    if get_owned_wallet_overview(&address, pubkey_hex, Some(&wallet_name)).await?.status == "active" { return Ok(address); }
    Err("New wallet activation is temporarily unavailable. You can restore an existing wallet with its recovery phrase.".into())
}

pub use wallet_activation::validate_request as validate_activation_request;

/// New registrations require the approved code as well as an initialized owner.
/// Recovery intentionally permits earlier, owner-controlled wallet code.
pub(crate) async fn get_registration_overview(
    address: &str,
    public_key: &str,
    name: &str,
    code_hash: &str,
) -> Result<WalletOverview, String> {
    wallet_overview::read_checked_with(
        address,
        |endpoint, query| async move { graphql_query(&endpoint, &query).await },
        |address, account| {
            wallet_activation::validate(account, address, public_key, Some(name))?;
            let code = account.get_code().ok_or("WALLET_ACTIVATION_IDENTITY")?;
            if hex::encode(code.repr_hash().as_slice()) != code_hash {
                return Err("WALLET_ACTIVATION_IDENTITY".into());
            }
            Ok(())
        },
    )
    .await
}

// ── Состояние сети для главного экрана ───────────────────────────────────────

/// Возвращает последний блок и средний TPS по короткому окну последних блоков.
///
/// Не используем Grafana как API приложения: её публичная панель показывает
/// 5-минутное значение, но программный доступ к метрике закрыт фильтром. Этот
/// запрос идёт напрямую в публичный GraphQL сети и потому остаётся доступным
/// пользователю независимо от панели мониторинга.
pub async fn get_network_status() -> Result<NetworkStatus, String> {
    let mut errors = Vec::new();
    // graphql_query уже повторяет запрос на КАЖДОМ хосте несколько раз —
    // этот внешний цикл добавляет ещё и переключение на запасной хост
    // (единственный основной адрес), если основной так и не ответил после всех
    // повторов.
    for endpoint in [MAINNET_URL] {
        match get_network_status_from(endpoint).await {
            Ok(status) => return Ok(status),
            Err(error) => errors.push(format!("{}: {}", endpoint, error)),
        }
    }

    Err(format!(
        "Не удалось подтвердить состояние сети ({})",
        errors.join("; ")
    ))
}

async fn get_network_status_from(endpoint: &str) -> Result<NetworkStatus, String> {
    // 60 блоков — компактный запрос, который не создаёт заметной нагрузки даже
    // при обновлении каждые 30 секунд. Он даёт текущую, сглаженную оценку TPS.
    const TPS_BLOCK_WINDOW: usize = 60;
    let query = format!(
        r#"{{ blockchain {{ blocks(last:{TPS_BLOCK_WINDOW}, allow_latest_inconsistent_data:true) {{ edges {{ node {{ seq_no gen_utime tr_count }} }} }} }} }}"#
    );
    let response = graphql_query(endpoint, &query).await?;

    let mut blocks: Vec<NetworkBlock> = response["data"]["blockchain"]["blocks"]["edges"]
        .as_array()
        .ok_or("GraphQL не вернул список блоков")?
        .iter()
        .filter_map(|edge| {
            let node = &edge["node"];
            Some(NetworkBlock {
                seq_no: node["seq_no"].as_u64()?,
                gen_utime: node["gen_utime"].as_u64()?,
                tr_count: node["tr_count"].as_u64().unwrap_or(0),
            })
        })
        .collect();

    if blocks.is_empty() {
        return Err("GraphQL не вернул ни одного блока".into());
    }

    blocks.sort_by_key(|block| block.seq_no);
    let latest = blocks.last().ok_or("Не найден последний блок")?;
    let oldest = blocks.first().ok_or("Не найден первый блок")?;
    let tps_window_sec = latest.gen_utime.saturating_sub(oldest.gen_utime);
    let transactions: u64 = blocks.iter().map(|block| block.tr_count).sum();
    let tps = if tps_window_sec > 0 {
        transactions as f64 / tps_window_sec as f64
    } else {
        0.0
    };
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    Ok(NetworkStatus {
        seq_no: latest.seq_no,
        gen_utime: latest.gen_utime,
        block_age_sec: now.saturating_sub(latest.gen_utime),
        tps,
        tps_window_sec,
    })
}

// ── Шаг 4: Балансы аккаунта ──────────────────────────────────────────────────

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AccountBalances {
    pub vmshell: String, // нативный газ-токен
    pub nackl: String,   // ECC index 1
    pub shell: String,   // ECC index 2
    pub usdc: String,    // ECC index 3
    // Exact units for monetary checks. None means BOC was unavailable or invalid.
    pub token_balances_nano: Option<std::collections::HashMap<u32, String>>,
    pub active: bool,
}

struct RawAccountInfo {
    active: bool,
    balance_hex: String,
    boc_b64: Option<String>,
}

// 17.08.2026: раньше graphql_query создавала НОВЫЙ reqwest::Client (= новый
// пул подключений с нуля) на каждый вызов — а вызывается она из 4 разных
// мест (баланс, история переводов, проверка активности аккаунта, статус сети),
// иногда почти одновременно. Открытие соединения с нуля на телефоне (особенно
// через VPN) не мгновенно, и при нескольких запросах вплотную друг к другу
// не хватало свободного слота для очередного нового соединения — отсюда
// "GraphQL: pool timed out while waiting for an open connection" в "Истории
// переводов", хотя сама блокчейн-нода в этот момент прекрасно отвечала: ошибка
// была в собственном управлении подключениями приложения, а не в сети.
// Один общий клиент на всё приложение (создаётся один раз, лениво) позволяет
// переиспользовать уже открытые соединения вместо того, чтобы каждый раз
// заново договариваться с сервером — и убирает саму причину нехватки слотов.
fn graphql_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(20))
            .build()
            .expect("не удалось создать HTTP-клиент для GraphQL")
    })
}

/// Единая точка для всех прямых GraphQL-запросов к ноде Ackinacki, с
/// повторными попытками на временные сбои. До 02.08.2026 каждое место в коде
/// (fetch_account_boc, query_account_info_in_dapp, get_account_activity_marker,
/// get_account_transactions, get_network_status_from) само по-своему решало,
/// повторять запрос или нет — большинство не повторяло вообще, и один же
/// сбой узла (пойманный живьём: HTML вместо JSON, HTTP 429 — см.
/// new_apk_plan_21.5.26.md §33.4/§35) тихо превращался в "аккаунт не найден"
/// или пустой список, без единой ошибки на экране. Теперь ретраи (сеть,
/// не-2xx статус, невалидный JSON тела) в одном месте — так же надёжно
/// работает и то, что забудут явно проверить в будущем.
pub(crate) async fn graphql_query(endpoint_base: &str, query: &str) -> Result<Value, String> {
    const MAX_ATTEMPTS: u32 = 4;

    let body = serde_json::json!({ "query": query });
    let client = graphql_client();

    // Основной и единственный рабочий путь — прямое чтение официальной ноды.
    // У каждого телефона уже есть собственный ограничитель частоты ниже и
    // повторы при временной ошибке. Не направляем обычные чтения через
    // media-server: его общий лимит превращал независимые запросы экранов в
    // очередь и заметно замедлял Маркет, кошелёк и историю.
    //
    // Код graphql_query_via_media_server сохранён отдельно для возможного
    // будущего решения с полноценным серверным кэшем, но сейчас не вызывается.

    let mut last_error = String::new();
    for attempt in 0..MAX_ATTEMPTS {
        let retry_delay = |error: &str| {
            tokio::time::sleep(retry_delay_with_jitter(graphql_retry_delay(error, attempt)))
        };

        // Не более трёх чтений GraphQL за секунду на экземпляр приложения.
        // Ограничитель учитывает и параллельные экраны, и повторы после ошибок.
        wait_graphql_rate_slot().await;
        let http_resp = match client
            .post(format!("{}/graphql", endpoint_base))
            .json(&body)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                last_error = format!("GraphQL: {}", e);
                if attempt + 1 < MAX_ATTEMPTS {
                    retry_delay(&last_error).await;
                    continue;
                }
                break;
            }
        };
        let status = http_resp.status();
        let bytes = match http_resp.bytes().await {
            Ok(b) => b,
            Err(e) => {
                last_error = format!("GraphQL body: {}", e);
                if attempt + 1 < MAX_ATTEMPTS {
                    retry_delay(&last_error).await;
                    continue;
                }
                break;
            }
        };

        if !status.is_success() {
            let preview: String = String::from_utf8_lossy(&bytes).chars().take(200).collect();
            last_error = format!("GraphQL вернул HTTP {}: {}", status, preview);
            if attempt + 1 < MAX_ATTEMPTS {
                retry_delay(&last_error).await;
                continue;
            }
            break;
        }

        match serde_json::from_slice::<Value>(&bytes) {
            Ok(value) => match validate_graphql_response(value) {
                Ok(value) => return Ok(value),
                // GraphQL может вернуть HTTP 200 вместе с ошибкой очереди.
                // Раньше такой ответ немедленно останавливал загрузку Маркета,
                // хотя правила ноды требуют повторить запрос через 5 секунд.
                Err(error) => {
                    last_error = error;
                    if attempt + 1 < MAX_ATTEMPTS {
                        retry_delay(&last_error).await;
                        continue;
                    }
                    break;
                }
            },
            Err(e) => {
                let preview: String = String::from_utf8_lossy(&bytes).chars().take(200).collect();
                last_error = format!("GraphQL parse: {} (тело: {})", e, preview);
                if attempt + 1 < MAX_ATTEMPTS {
                    retry_delay(&last_error).await;
                    continue;
                }
                break;
            }
        }
    }
    Err(if last_error.is_empty() {
        "GraphQL: нет ответа от сети".to_string()
    } else {
        last_error
    })
}

/// Возвращает `None` только когда наш сервер недоступен: тогда GraphQL
/// безопасно использует официальный endpoint напрямую.
#[allow(dead_code)] // Маршрут сохранён для отдельного будущего решения с серверным кэшем.
async fn graphql_query_via_media_server(
    client: &reqwest::Client,
    body: &Value,
) -> Result<Option<Value>, String> {
    let base = match crate::require_media_server_url() {
        Ok(url) => url,
        Err(_) => return Ok(None),
    };
    let endpoint = match crate::resolve_url(base, "/api/blockchain/graphql") {
        Ok(url) => url,
        Err(_) => return Ok(None),
    };
    let response = match client.post(endpoint).json(body).send().await {
        Ok(response) => response,
        Err(_) => return Ok(None),
    };
    let status = response.status();
    let bytes = match response.bytes().await {
        Ok(bytes) => bytes,
        Err(_) => return Ok(None),
    };
    // Прокси — только ускоряющая прослойка, а не единственная точка чтения.
    // На старом сервере или при неполном деплое маршрут может отсутствовать
    // (404), а при обновлении сервера — временно отвечать 4xx/5xx. Ни один из
    // этих ответов не должен останавливать приложение: ниже graphql_query()
    // честно перейдёт на прямое чтение официальной ноды с локальным лимитом.
    if !status.is_success() {
        return Ok(None);
    }
    match serde_json::from_slice::<Value>(&bytes) {
        Ok(value) => Ok(Some(value)),
        // Повреждённый ответ промежуточного сервера тоже не повод лишать
        // пользователя Маркета: используем тот же проверенный fallback.
        Err(_) => Ok(None),
    }
}

fn validate_graphql_response(value: Value) -> Result<Value, String> {
    if let Some(errors) = value["errors"].as_array() {
        if !errors.is_empty() {
            let msg = errors[0]["message"].as_str().unwrap_or("Ошибка GraphQL");
            return Err(format!("GraphQL: {}", msg));
        }
    }
    Ok(value)
}

/// Получить информацию об аккаунте через GraphQL blockchain.account
async fn query_account_info(address: &str) -> Result<RawAccountInfo, String> {
    let account_id = extract_account_id(address);

    // Сначала пробуем в общем DAPP приложения (PM5, ExchangeVault, DappConfig
    // живут в нём). Если аккаунт там не найден (info == null) — и только если
    // это ЗАВЕДОМО самодостаточный DAPP-контракт (сам PM5 или Multisig, у них
    // dapp_id == их же адрес) — пробуем ещё раз с dapp_id = адрес самого
    // аккаунта. Без этого баланс мультисига всегда показывался нулём.
    //
    // ⚠️ 31.07.2026: этот fallback НЕЛЬЗЯ применять к произвольным адресам
    // (кошелькам PrivateNoteV3 и т.п.) — проверено напрямую через GraphQL:
    // blockchain.account(account_id: X, dapp_id: X) у сети Acki Nacki отдаёт
    // данные аккаунта X целиком БЕЗ проверки, что dapp_id действительно X —
    // по сути dapp_id в этом частном случае сетью не проверяется вообще. Из-за
    // этого при смене PM5 (новый dapp_id) баланс кошелька, задеплоенного под
    // СТАРЫМ dapp, продолжал показываться как настоящий (утечка через этот
    // fallback), хотя по факту кошелёк не существует в новом DAPP. Разбор —
    // PM5.md, New_datafiles.md.
    if let Some(mut info) = query_account_info_in_dapp(&account_id, DAPP_ID).await? {
        // BOC нужен только для дополнительных ECC-балансов. Некоторые BK-ноды
        // нестабильно обрабатывают это поле, поэтому его ошибка не должна
        // скрывать уже полученный базовый баланс VMSHELL.
        info.boc_b64 = tokio::time::timeout(
            Duration::from_secs(8),
            load_account_boc(&account_id, DAPP_ID),
        )
        .await
        .ok()
        .flatten();
        return Ok(info);
    }
    if is_self_dapp_address(&account_id) {
        if let Some(mut info) = query_account_info_in_dapp(&account_id, &account_id).await? {
            info.boc_b64 = tokio::time::timeout(
                Duration::from_secs(8),
                load_account_boc(&account_id, &account_id),
            )
            .await
            .ok()
            .flatten();
            return Ok(info);
        }
    }
    Ok(RawAccountInfo {
        active: false,
        balance_hex: "0x0".into(),
        boc_b64: None,
    })
}

/// Заведомо самодостаточные DAPP-контракты проекта (dapp_id == их же адрес).
/// PrivateNoteV3-кошельки, ExchangeVault5 и DappConfig сюда НЕ входят — они
/// живут внутри DAPP текущего PM5, а не образуют свой собственный.
fn is_self_dapp_address(account_id: &str) -> bool {
    let account_id = account_id.to_ascii_lowercase();
    account_id == extract_account_id(PM_ADDRESS).to_ascii_lowercase()
        || account_id == extract_account_id(MULTISIG_ADDRESS).to_ascii_lowercase()
}

/// Один запрос баланса для конкретного dapp_id. Возвращает None, если аккаунт в
/// этом DAPP не существует (info == null), иначе Some(данные).
async fn query_account_info_in_dapp(
    account_id: &str,
    dapp_id: &str,
) -> Result<Option<RawAccountInfo>, String> {
    // Не добавлять boc к этому запросу: на части узлов запрос scalar-полей
    // вместе с BOC приводит к ошибке BK API и ломает отображение всех балансов.
    let query = format!(
        r#"{{ blockchain {{ account(account_id:"{account_id}", dapp_id:"{dapp_id}") {{ info {{ balance acc_type }} }} }} }}"#,
    );

    // Основной и резервный endpoint: ноды могут временно расходиться по
    // доступности, особенно при работе через VPN.
    let mut last_error: Option<String> = None;
    let mut saw_null = false;
    for endpoint in [MAINNET_URL] {
        match graphql_query(endpoint, &query).await {
            Ok(resp) => {
                let info = &resp["data"]["blockchain"]["account"]["info"];
                if info.is_null() {
                    saw_null = true;
                    continue;
                }
                return Ok(Some(RawAccountInfo {
                    active: info["acc_type"].as_i64().unwrap_or(0) == 1,
                    balance_hex: info["balance"].as_str().unwrap_or("0x0").to_string(),
                    boc_b64: None,
                }));
            }
            Err(error) => last_error = Some(error),
        }
    }

    if saw_null {
        Ok(None)
    } else {
        Err(last_error.unwrap_or_else(|| "GraphQL: аккаунт не найден".to_string()))
    }
}

/// BOC запрашивается отдельно и является необязательным: если BK API временно
/// не отдаёт его, VMSHELL всё равно показывается пользователю.
async fn load_account_boc(account_id: &str, dapp_id: &str) -> Option<String> {
    let query = format!(
        r#"{{ blockchain {{ account(account_id:"{account_id}", dapp_id:"{dapp_id}") {{ info {{ boc }} }} }} }}"#,
    );
    for endpoint in [MAINNET_URL] {
        match graphql_query(endpoint, &query).await {
            Ok(resp) => {
                if let Some(boc) = resp["data"]["blockchain"]["account"]["info"]["boc"].as_str() {
                    return Some(boc.to_string());
                }
            }
            Err(error) => {
                eprintln!("[blockchain] BOC недоступен через {}: {}", endpoint, error);
            }
        }
    }
    None
}

/// Только баланс VMSHELL в нано — быстрая проверка "хватит ли газа" перед
/// отправкой транзакции, без разбора ECC-балансов (NACKL/SHELL/USDC) из BOC.
pub async fn get_vmshell_balance_nano(address: &str) -> Result<u128, String> {
    let info = query_account_info(address).await?;
    Ok(u128::from_str_radix(info.balance_hex.trim_start_matches("0x"), 16).unwrap_or(0))
}

/// Получить все балансы: VMSHELL (hex из GraphQL) + ECC (из BOC)
pub async fn get_account_balances(address: &str) -> Result<AccountBalances, String> {
    let info = query_account_info(address).await?;

    let vmshell_nano =
        u128::from_str_radix(info.balance_hex.trim_start_matches("0x"), 16).unwrap_or(0);
    let vmshell = fmt_nano(vmshell_nano);

    let exact = info.boc_b64.as_deref().and_then(|boc| parse_ecc_balances_nano(boc).ok());
    let (nackl, shell, usdc) = exact.as_ref().map(|balances| (
        fmt_nano(balances[&1]), fmt_nano(balances[&2]),
        format!("{:.4}", balances[&3] as f64 / 1_000_000.0),
    )).unwrap_or_else(zero_balances);
    let token_balances_nano = exact.map(|balances| balances.into_iter()
        .map(|(token, amount)| (token, amount.to_string())).collect());

    Ok(AccountBalances {
        vmshell,
        nackl,
        shell,
        usdc,
        token_balances_nano,
        active: info.active,
    })
}

/// Вернуть нулевые ECC балансы (заглушка для MVP)
fn zero_balances() -> (String, String, String) {
    (
        "0.0000".to_string(),
        "0.0000".to_string(),
        "0.0000".to_string(),
    )
}

/// Парсить ECC балансы из BOC аккаунта.
/// Возвращает точные минимальные единицы валют 1/2/3.
fn parse_ecc_balances_nano(boc_b64: &str) -> Result<std::collections::HashMap<u32, u128>, String> {
    let boc = b64_decode(boc_b64)?;
    let cell = read_single_root_boc(&boc).map_err(|e| format!("parse account BOC: {}", e))?;

    let account =
        Account::construct_from_cell(cell).map_err(|e| format!("Account from cell: {}", e))?;

    ecc_balances_nano(account.balance().ok_or("Account balance unavailable")?)
}

pub(crate) fn ecc_balances_nano(balance: &tvm_block::CurrencyCollection)
    -> Result<std::collections::HashMap<u32, u128>, String> {
    (1..=3).map(|token| {
        let amount = match balance.get_other(token).map_err(|e| format!("Token balance: {e}"))? {
            Some(value) => value.value().to_u128().ok_or("Token balance exceeds uint128")?,
            None => 0,
        };
        Ok((token, amount))
    }).collect()
}

// ── Перевод токенов ───────────────────────────────────────────────────────────

// Transfers are prepared in wallet_transfer and durably reserved before sending.

/// Оценка сетевой комиссии для пакетного перевода (contract getter
/// estimateBatchTransferGas — растёт с числом получателей).
pub async fn estimate_batch_transfer_fee(
    pn_address: &str,
    recipient_count: u16,
) -> Result<TransferFeeQuote, String> {
    let vmshell_nano = estimate_pn_batch_transfer_gas(pn_address, recipient_count).await?;
    Ok(TransferFeeQuote {
        vmshell_nano: vmshell_nano.to_string(),
    })
}

pub async fn estimate_transfer_fee(
    pn_address: &str,
    token: &str,
) -> Result<TransferFeeQuote, String> {
    let vmshell_nano = if token == "VMSHELL" {
        let empty_cell = tvm_types::BuilderData::new()
            .into_cell()
            .map_err(|e| format!("empty cell: {}", e))?;
        estimate_pn_execute_gas(&pn_address, empty_cell).await?
    } else {
        estimate_pn_withdraw_gas(&pn_address).await?
    };
    Ok(TransferFeeQuote {
        vmshell_nano: vmshell_nano.to_string(),
    })
}

/// Одна запись истории переводов аккаунта (на основе сообщений аккаунта)
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct TxRecord {
    pub id: String,        // message id
    pub timestamp: u64,    // unix секунды (created_at)
    pub is_incoming: bool, // true = перевод пришёл НА наш адрес (dst == address)
    pub vmshell: String,   // "+0.0989" или "" если ноль
    pub nackl: String,     // "+21.8999" или "" (ECC currency 1, 9 знаков)
    pub shell: String,     // "" или сумма   (ECC currency 2, 9 знаков)
    pub usdc: String,      // "" или сумма   (ECC currency 3, 6 знаков)
    /// Точная величина токена без округления интерфейса.
    #[serde(default)]
    pub nackl_nano: String,
    #[serde(default)]
    pub shell_nano: String,
    #[serde(default)]
    pub usdc_nano: String,
    /// Фактическая комиссия транзакции в VMSHELL из `total_fees`.
    pub network_fee_vmshell: String,
    #[serde(default)]
    pub vmshell_nano: String,
    #[serde(default)]
    pub history_verified: bool,
    #[serde(default)]
    pub delivery_status: String,
    pub comment: String,      // "Входящий перевод" / "Исходящий перевод"
    pub counterparty: String, // адрес второй стороны (0:hex) — для экрана деталей
    #[serde(default)]
    pub market_context: Option<crate::market::payment_history::PaymentContext>,
}

/// Дешёвый маркер активности аккаунта для «умного polling»: id последней
/// транзакции. Если между опросами маркер не изменился — на аккаунте ничего не
/// произошло, и полные данные перезагружать не нужно. Всего один лёгкий
/// GraphQL-запрос (в отличие от get_account_transactions, который листает
/// страницы). Для PM5 account_id == dapp_id == DAPP_ID — тогда маркер меняется
/// при ЛЮБОМ действии на маркете (новое событие, ставка, смена статуса и т.д.).
/// Пустая строка = у аккаунта ещё нет транзакций (это не ошибка).
pub async fn get_account_activity_marker(
    account_id: &str,
    dapp_id: &str,
) -> Result<String, String> {
    let query = format!(
        r#"{{ blockchain {{ account(account_id:"{account_id}", dapp_id:"{dapp_id}") {{
            transactions(last:1) {{ edges {{ node {{ id }} }} }}
        }} }} }}"#,
    );
    let resp = graphql_query(MAINNET_URL, &query).await?;

    let id = resp["data"]["blockchain"]["account"]["transactions"]["edges"]
        .get(0)
        .and_then(|e| e["node"]["id"].as_str())
        .unwrap_or("")
        .to_string();
    Ok(id)
}

#[path = "chain_cursor.rs"]
pub mod chain_cursor;
pub use chain_cursor::{GlobalTransactionPage, get_finalized_timestamp,
    get_latest_global_transaction_cursor, get_global_transactions_after};

/// Compatibility for watcher/audit readers: a bounded recent window, not full history.
pub async fn get_account_transactions(address:&str,target_count:u32,resolve_market:bool)->Result<Vec<TxRecord>,String>{
    wallet_history::recent(address,target_count,resolve_market).await
}

/// Отправить один уже подписанный BOC. Повтор использует тот же BOC и `msg_id`,
/// поэтому не создаёт вторую пользовательскую операцию.
async fn send_boc_rest(
    msg_id: &str,
    msg_b64: &str,
    dapp_id: &str,
    account_id: &str,
    expires_at: u32,
) -> Result<String, String> {
    const NORMAL_MAX_ATTEMPTS: u32 = 3;
    const QUEUE_MAX_ATTEMPTS: u32 = 24; // до ~2 минут с интервалом 5 секунд
    const NORMAL_RETRY_DELAY: Duration = Duration::from_secs(2);
    const QUEUE_RETRY_DELAY: Duration = Duration::from_secs(5);

    let payload = build_sdk3_message_payload(msg_id, msg_b64, dapp_id, account_id, expires_at)?;

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| format!("reqwest: {}", e))?;

    let mut last_err: Option<String>;
    let mut normal_attempts = 0u32;
    let mut queue_attempts = 0u32;
    let mut retry_delay = None;

    loop {
        if let Some(delay) = retry_delay.take() {
            tokio::time::sleep(delay).await;
        }

        if (now_millis() / 1000) as u32 >= expires_at {
            return Err(format!(
                "Confirmation timed out (ID: {}). The result is unknown. Check your history before retrying.",
                short_message_id(msg_id)
            ));
        }

        // Общий лимит для всех внешних сообщений из этого приложения:
        // максимум 3 отправки за скользящее окно в 1 секунду.
        wait_outbound_rate_slot().await;
        crate::operation_scope::checkpoint()?;

        // Шаг 1: отправить HTTP-запрос
        let http_resp = match client
            .post(format!("{}/v2/messages", MAINNET_URL))
            .json(&payload)
            .send()
            .await
        {
            Ok(r) => r,
            Err(e) => {
                normal_attempts += 1;
                last_err = Some(format!("Нет соединения с блокчейном: {}", e));
                if normal_attempts >= NORMAL_MAX_ATTEMPTS {
                    break;
                }
                retry_delay = Some(retry_delay_with_jitter(NORMAL_RETRY_DELAY));
                continue;
            }
        };

        let status = http_resp.status();

        // Шаг 2: прочитать тело как текст
        let body = match http_resp.text().await {
            Ok(t) => t,
            Err(e) => {
                normal_attempts += 1;
                last_err = Some(format!("Ошибка чтения ответа: {}", e));
                if normal_attempts >= NORMAL_MAX_ATTEMPTS {
                    break;
                }
                retry_delay = Some(retry_delay_with_jitter(NORMAL_RETRY_DELAY));
                continue;
            }
        };

        // Очередь может сообщить об ошибке как HTTP 429/5xx, так и успешным
        // HTTP-ответом с JSON. В обоих случаях применяем редкий retry.
        if is_queue_full_error(&body) {
            queue_attempts += 1;
            last_err = Some("queue_overflow".to_string());
            if queue_attempts >= QUEUE_MAX_ATTEMPTS {
                break;
            }
            retry_delay = Some(retry_delay_with_jitter(QUEUE_RETRY_DELAY));
            continue;
        }

        // Шаг 3: постоянный 4xx не повторяем. 429 и 5xx временные: для 429
        // используем тот же редкий интервал, что и при переполнении очереди.
        if !status.is_success() {
            let error = format!("HTTP {}: {}", status.as_u16(), &body[..body.len().min(200)]);
            if is_rate_limited_status(status.as_u16()) {
                queue_attempts += 1;
                last_err = Some("rate_limited".to_string());
                if queue_attempts >= QUEUE_MAX_ATTEMPTS {
                    break;
                }
                retry_delay = Some(retry_delay_with_jitter(QUEUE_RETRY_DELAY));
                continue;
            }
            if !should_retry_http_status(status.as_u16()) {
                return Err(error);
            }
            normal_attempts += 1;
            last_err = Some(error);
            if normal_attempts >= NORMAL_MAX_ATTEMPTS {
                break;
            }
            retry_delay = Some(retry_delay_with_jitter(NORMAL_RETRY_DELAY));
            continue;
        }

        // HTTP 2xx подтверждает доставку ответа, но не принятие BOC. Принятие
        // определяется только обязательными полями result/error.
        match parse_message_api_response(&body, msg_id) {
            Ok(result) => return Ok(result),
            Err(error) if is_queue_full_error(&error) => {
                queue_attempts += 1;
                last_err = Some("queue_overflow".to_string());
                if queue_attempts >= QUEUE_MAX_ATTEMPTS {
                    break;
                }
                retry_delay = Some(retry_delay_with_jitter(QUEUE_RETRY_DELAY));
            }
            // HTTP-ответ ноды иногда не отражает судьбу уже принятого BOC:
            // транзакция может появиться в блокчейне чуть позже. Нельзя
            // повторно отправлять операцию в таком случае — это могло бы
            // создать вторую ставку или второй перевод. Вместо этого сверяем
            // тот же уникальный message ID несколько раз. Это общий путь для
            // публичных и приватных пари, вторички и переводов.
            Err(_) => {
                match external_message_execution(msg_id, dapp_id, account_id).await {
                    Ok(Some(true)) => return Ok(format!("accepted:{}", msg_id)),
                    Ok(Some(false)) => return Err(
                        "Действие отклонено контрактом и не выполнено. Проверьте данные и повторите позже."
                            .to_string()
                    ),
                    Ok(None) | Err(_) => return Err(
                        "Нода вернула противоречивый технический ответ. Действие могло быть принято; не повторяйте его сразу — обновите экран через несколько секунд."
                            .to_string()
                    ),
                }
            }
        }
    }

    if last_err.as_deref() == Some("rate_limited") {
        Err("Узел временно ограничил частоту запросов. Повторите операцию через пару минут.".into())
    } else if queue_attempts > 0 {
        Err("Очередь блокчейн-узла переполнена. Повторите отправку через пару минут.".into())
    } else {
        Err(last_err.unwrap_or_else(|| "Нет ответа от сети".to_string()))
    }
}

fn should_retry_http_status(status: u16) -> bool {
    (500..=599).contains(&status)
}

fn is_rate_limited_status(status: u16) -> bool {
    status == 429
}

fn parse_message_api_response(body: &str, msg_id: &str) -> Result<String, String> {
    let json_val: Value = serde_json::from_str(body).map_err(|_| {
        format!(
            "Нода вернула непонятный ответ для операции {}. Проверьте историю кошелька позже.",
            short_message_id(msg_id)
        )
    })?;
    let item = if let Some(items) = json_val.as_array() {
        items
            .first()
            .cloned()
            .ok_or_else(|| "Нода вернула пустой ответ на отправку операции".to_string())?
    } else {
        json_val
    };
    if let Some(error) = item.get("error") {
        if !error.is_null() && error.as_bool() != Some(false) {
            return Err(format!(
                "Нода отклонила операцию {}. Проверьте данные и повторите позже.",
                short_message_id(msg_id)
            ));
        }
    }
    if let Some(result) = item.get("result") {
        if result.is_null() || result.as_bool() == Some(false) {
            return Err(format!(
                "Нода не подтвердила принятие операции {}",
                short_message_id(msg_id)
            ));
        }
        if let Some(text) = result.as_str() {
            return Ok(format!("accepted:{}:{}", msg_id, text));
        }
        return Ok(format!("accepted:{}", msg_id));
    }
    if item.get("error").and_then(Value::as_bool) == Some(false)
        && item.get("id").and_then(Value::as_str) == Some(msg_id)
    {
        return Ok(format!("accepted:{}", msg_id));
    }
    Err(format!(
        "Нода не подтвердила принятие операции {}: в ответе нет result",
        short_message_id(msg_id)
    ))
}

/// Проверяет, исполнилось ли конкретное внешнее сообщение после
/// неоднозначного ответа ноды. Обычные успешные отправки сюда не попадают и
/// не становятся медленнее. Проверяется только тот BOC, который уже был
/// подписан и отправлен: повторной пользовательской операции здесь нет.
async fn external_message_execution(
    msg_id: &str,
    dapp_id: &str,
    account_id: &str,
) -> Result<Option<bool>, String> {
    const MAX_CONFIRMATION_ATTEMPTS: u32 = 5;
    const CONFIRMATION_DELAY: Duration = Duration::from_secs(2);

    let mut last_error = None;
    for attempt in 0..MAX_CONFIRMATION_ATTEMPTS {
        match external_message_execution_once(msg_id, dapp_id, account_id).await {
            Ok(Some(result)) => return Ok(Some(result)),
            Ok(None) => {}
            Err(error) => last_error = Some(error),
        }

        if attempt + 1 < MAX_CONFIRMATION_ATTEMPTS {
            tokio::time::sleep(CONFIRMATION_DELAY).await;
        }
    }

    if let Some(error) = last_error {
        Err(error)
    } else {
        Ok(None)
    }
}

/// Один безопасный поиск уже отправленного сообщения в цепочке.
async fn external_message_execution_once(
    msg_id: &str,
    dapp_id: &str,
    account_id: &str,
) -> Result<Option<bool>, String> {
    let query = external_message_query(account_id, dapp_id)?;

    let mut last_error = None;
    for endpoint in [MAINNET_URL] {
        match graphql_query(endpoint, &query).await {
            Ok(response) => {
                let edges = response["data"]["blockchain"]["account"]["transactions"]["edges"]
                    .as_array()
                    .ok_or("GraphQL не вернул транзакции аккаунта")?;
                for edge in edges {
                    let node = &edge["node"];
                    if node["in_msg"].as_str() == Some(msg_id) {
                        let succeeded = !node["aborted"].as_bool().unwrap_or(true)
                            && node["compute"]["success"].as_bool().unwrap_or(false);
                        return Ok(Some(succeeded));
                    }
                }
                return Ok(None);
            }
            Err(error) => last_error = Some(error),
        }
    }

    Err(last_error.unwrap_or_else(|| "Нет ответа от GraphQL".to_string()))
}

fn external_message_query(account_id: &str, dapp_id: &str) -> Result<String, String> {
    validate_sdk3_id("account_id", account_id)?;
    validate_sdk3_id("dapp_id", dapp_id)?;
    Ok(format!(
        r#"{{ blockchain {{ account(account_id:"{account_id}", dapp_id:"{dapp_id}") {{
            transactions(last:50, allow_latest_inconsistent_data:true) {{
                edges {{ node {{ in_msg aborted compute {{ success }} }} }}
            }}
        }} }} }}"#,
    ))
}

fn retry_delay_with_jitter(base: Duration) -> Duration {
    base + Duration::from_millis(now_millis() % 251)
}

fn short_message_id(message_id: &str) -> String {
    if message_id.len() <= 14 {
        return message_id.to_string();
    }
    format!(
        "{}…{}",
        &message_id[..8],
        &message_id[message_id.len() - 6..]
    )
}

fn is_queue_full_error(text: &str) -> bool {
    let normalized = text.to_ascii_lowercase();
    normalized.contains("queue is full")
        || normalized.contains("queue_full")
        || normalized.contains("queue_overflow")
        || normalized.contains("queue overflow")
        || normalized.contains("too_many_requests")
        || normalized.contains("too many requests")
}

/// Пауза между повторными чтениями GraphQL. Ответ «очередь занята» — особый
/// случай: команда сети предписывает повторять его примерно через 5 секунд.
fn graphql_retry_delay(error: &str, attempt: u32) -> Duration {
    const BASE_DELAY_MS: u64 = 500;
    if is_queue_full_error(error) {
        Duration::from_secs(5)
    } else {
        Duration::from_millis(BASE_DELAY_MS * (attempt as u64 + 1))
    }
}

// Ограничители живут на уровне процесса приложения, поэтому учитывают
// параллельные отправки/чтения с разных экранов и не дают им превысить лимит
// узла даже при одновременном обновлении кошелька, маркета и уведомлений.
static GRAPHQL_REQUEST_TIMES: OnceLock<Mutex<VecDeque<Instant>>> = OnceLock::new();
static OUTBOUND_REQUEST_TIMES: OnceLock<Mutex<VecDeque<Instant>>> = OnceLock::new();

async fn wait_graphql_rate_slot() {
    // Подтверждённый командой Acki Nacki предел: не больше трёх чтений GQL
    // в секунду с одного IP. Это штатный рабочий лимит приложения.
    wait_rate_slot(&GRAPHQL_REQUEST_TIMES, 3).await;
}

async fn wait_outbound_rate_slot() {
    // Подтверждённый командой Acki Nacki предел: не больше трёх внешних
    // сообщений в секунду с одного IP. При queue is full повторяем раз в 5 с.
    wait_rate_slot(&OUTBOUND_REQUEST_TIMES, 3).await;
}

async fn wait_rate_slot(store: &'static OnceLock<Mutex<VecDeque<Instant>>>, max_requests: usize) {
    const WINDOW: Duration = Duration::from_secs(1);

    loop {
        let delay = {
            let mutex = store.get_or_init(|| Mutex::new(VecDeque::new()));
            let mut times = mutex
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            let now = Instant::now();
            while times
                .front()
                .is_some_and(|time| now.duration_since(*time) >= WINDOW)
            {
                times.pop_front();
            }
            if times.len() < max_requests {
                times.push_back(now);
                None
            } else {
                times
                    .front()
                    .map(|time| WINDOW.saturating_sub(now.duration_since(*time)))
            }
        };

        match delay {
            Some(delay) if !delay.is_zero() => tokio::time::sleep(delay).await,
            _ => return,
        }
    }
}

/// Формат внешнего сообщения для Ackinacki node 1.x (SDK 3.0).
fn build_sdk3_message_payload(
    msg_id: &str,
    msg_b64: &str,
    dapp_id: &str,
    account_id: &str,
    expire_at: u32,
) -> Result<Value, String> {
    validate_sdk3_id("dapp_id", dapp_id)?;
    validate_sdk3_id("account_id", account_id)?;

    Ok(serde_json::json!([{
        "id":                msg_id,
        "body":              msg_b64,
        "expire_at":         expire_at,
        "thread_id":         null,
        "ext_message_token": null,
        "dapp_id":           dapp_id,
        "account_id":        account_id
    }]))
}

// ── Вспомогательные функции ───────────────────────────────────────────────────

pub(crate) fn b64_encode(data: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD.encode(data)
}

pub(crate) fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(s.trim())
        .map_err(|e| format!("base64 decode: {}", e))
}

pub(crate) fn fmt_nano(nano: u128) -> String {
    format!("{:.4}", nano as f64 / 1_000_000_000.0)
}

pub(crate) fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_token_balances_keep_one_unit_large_values_and_known_zero_distinct_from_unknown() {
        let mut balance = tvm_block::CurrencyCollection::default();
        balance.set_other(1, 1).unwrap();
        balance.set_other(3, 9_007_199_254_740_993).unwrap();
        let values = ecc_balances_nano(&balance).unwrap();
        assert_eq!(values[&1], 1);
        assert_eq!(values[&2], 0);
        assert_eq!(values[&3], 9_007_199_254_740_993);
        balance.set_other_ex(1, &tvm_block::VarUInteger32::from_two_u128(1, 0).unwrap()).unwrap();
        assert!(ecc_balances_nano(&balance).is_err());
        assert!(parse_ecc_balances_nano("not a BOC").is_err());
    }

    #[test]
    fn confirmation_query_has_valid_string_delimiters_and_validated_ids() {
        let account = "a".repeat(64);
        let dapp = "b".repeat(64);
        let query = external_message_query(&account, &dapp).unwrap();
        assert!(query.contains(&format!("account_id:\"{account}\"")));
        assert!(query.contains(&format!("dapp_id:\"{dapp}\"")));
        assert!(!query.contains('\\'));
        assert!(external_message_query("\"}) { malicious", &dapp).is_err());
        assert!(external_message_query(&account, "0:wrong-format").is_err());
    }

    #[test]
    fn extracts_account_id_from_supported_address_formats() {
        let account_id = "a".repeat(64);
        let dapp_id = "b".repeat(64);

        assert_eq!(extract_account_id(&format!("0:{}", account_id)), account_id);
        assert_eq!(
            extract_account_id(&format!("{}::{}", dapp_id, account_id)),
            account_id
        );
    }

    #[test]
    fn transaction_addresses_hide_empty_and_system_sources() {
        let dapp_id = "b".repeat(64);
        let user_id = "c".repeat(64);
        let system_id = "a".repeat(64);

        assert_eq!(message_legacy_address(""), None);
        assert_eq!(message_display_address(""), None);
        assert!(is_system_message_account(&system_id));
        assert_eq!(
            message_display_address(&format!("{}::{}", dapp_id, system_id)),
            None
        );
        assert_eq!(
            message_display_address(&format!("{}::{}", dapp_id, user_id)),
            Some(format!("{}::{}", dapp_id, user_id)),
        );
    }

    #[test]
    fn builds_sdk3_wire_payload_without_legacy_field() {
        let dapp_id = "a".repeat(64);
        let account_id = "b".repeat(64);
        let payload =
            build_sdk3_message_payload("message-id", "boc", &dapp_id, &account_id, 1_234_567)
                .expect("valid SDK 3.0 payload");
        let message = &payload[0];

        assert_eq!(message["dapp_id"], dapp_id);
        assert_eq!(message["account_id"], account_id);
        assert_eq!(message["expire_at"], 1_234_567);
        assert!(message.get("dst_dapp_id").is_none());
    }

    #[test]
    fn rejects_prefixed_or_short_sdk3_ids() {
        let valid_id = "a".repeat(64);

        assert!(build_sdk3_message_payload("id", "boc", "0x1234", &valid_id, 1).is_err());
        assert!(build_sdk3_message_payload("id", "boc", &valid_id, "0:1234", 1).is_err());
    }

    #[test]
    fn message_api_rejects_non_queue_error_even_with_http_success() {
        let result = parse_message_api_response(
            r#"[{"id":"abc","error":{"message":"invalid signature"}}]"#,
            "abc",
        );
        assert!(result.unwrap_err().contains("Нода отклонила операцию"));
    }

    #[test]
    fn message_api_accepts_result_or_matching_false_error() {
        assert!(
            parse_message_api_response(r#"[{"result":"queued"}]"#, "abc")
                .expect("result")
                .starts_with("accepted:abc")
        );
        assert!(
            parse_message_api_response(r#"[{"id":"abc","error":false}]"#, "abc")
                .expect("matching id")
                .starts_with("accepted:abc")
        );
    }

    #[test]
    fn queue_full_detection_and_unknown_body_are_not_accepted() {
        assert!(is_queue_full_error("queue is full"));
        assert!(is_queue_full_error("HTTP 429 too_many_requests"));
        assert!(parse_message_api_response("not-json", "abc").is_err());
    }

    #[test]
    fn only_temporary_http_errors_get_retry_policy() {
        assert!(should_retry_http_status(500));
        assert!(should_retry_http_status(503));
        assert!(!should_retry_http_status(400));
        assert!(!should_retry_http_status(422));
        // 429 обрабатывается отдельно с очередной паузой 5 секунд.
        assert!(is_rate_limited_status(429));
        assert!(!is_rate_limited_status(500));
    }

    #[test]
    fn graphql_queue_error_waits_five_seconds_before_retry() {
        assert_eq!(
            graphql_retry_delay("queue is full", 0),
            Duration::from_secs(5)
        );
        assert_eq!(
            graphql_retry_delay("HTTP 429 too_many_requests", 3),
            Duration::from_secs(5)
        );
        assert_eq!(
            graphql_retry_delay("temporary network error", 1),
            Duration::from_secs(1)
        );
    }


}
