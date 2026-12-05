// exchange.rs — ExchangeVault: чтение доступности обмена и отправка swap через PN3.

use ed25519_dalek::SigningKey;
use num_traits::ToPrimitive;
use serde::{Deserialize, Serialize};
use tvm_abi::{Contract, Function, Token, TokenValue, Uint as AbiUint};
use tvm_block::{MsgAddress, MsgAddressInt};


use crate::market::run_abi_getter_generic;

// ExchangeVault5 — 09.07.2026: код указывал на старый ExchangeVault (ещё для
// PM4, задеплоен 01.07.2026), который никогда не переключили на ExchangeVault5
// при переходе на PM5, хотя ExchangeVault5 был задеплоен и активен уже 08.07.2026
// (см. New_datafiles.md). ExchangeVault5 убрал старую SHELL-комиссию
// (_settleServiceFee — тот же баг, что чинили в PM5) в пользу точных
// газовых геттеров (estimateExchangeGas), поэтому старая функция
// estimateServiceFee в нём больше не существует.
// ExchangeVault5 v2 — задеплоен 31.07.2026 через новый PM5 v2 (наследует его
// DAPP). Прежний адрес жил в DAPP старого, необратимо сломанного PM5 —
// см. PM5.md §24. Подробности — New_datafiles.md.
const EXCHANGE_VAULT_ADDRESS: &str =
    "0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94";

pub fn exchange_vault_address() -> &'static str {
    EXCHANGE_VAULT_ADDRESS
}

pub(crate) const EXCHANGE_ABI_JSON: &str = include_str!("../../assets/ExchangeVault5.abi.json");
pub(crate) const EXCHANGE_DECODE_ABI_JSON: &str = include_str!("../../assets/ExchangeVault5_decode.abi.json");

const TOKEN_NACKL: u32 = 1;
const TOKEN_SHELL: u32 = 2;
const TOKEN_USDC: u32 = 3;
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExchangeAvailability {
    pub from_token: String,
    pub to_token: String,
    pub amount_in_nano: String,
    pub amount_out_nano: String,
    pub max_amount_in_nano: String,
    pub available_amount_out_nano: String,
    pub can_exchange: bool,
    pub vmshell_fee_nano: String,
}

pub(crate) fn token_id(symbol: &str) -> Result<u32, String> {
    match symbol.trim().to_uppercase().as_str() {
        "NACKL" => Ok(TOKEN_NACKL),
        "SHELL" => Ok(TOKEN_SHELL),
        "USDC" => Ok(TOKEN_USDC),
        other => Err(format!("Неподдерживаемый токен обменника: {}", other)),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExchangeVmshellRefillConfig {
    pub threshold_nano: String,
    pub amount_nano: String,
}

/// Прочитать текущий порог/сумму автопополнения VMSHELL у ExchangeVault5
/// (getTokens()/gosh.mintshell() — тот же механизм, что и CFG_VMSHELL_REFILL_*
/// у PM5, но здесь это не общий конфиг, а отдельные переменные контракта,
/// см. PM5_GAS_TEST_LOG.md §6). Публичный getter, прав администратора не требует.
pub async fn get_exchange_vmshell_refill() -> Result<ExchangeVmshellRefillConfig, String> {
    let threshold_tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "vmshellRefillThreshold",
        &[],
    )
    .await?;
    let amount_tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "vmshellRefillAmount",
        &[],
    )
    .await?;
    Ok(ExchangeVmshellRefillConfig {
        threshold_nano: tok_u128(&threshold_tokens, "vmshellRefillThreshold")
            .map_err(|_|"EXCHANGE_ADMIN_READ")?
            .to_string(),
        amount_nano: tok_u128(&amount_tokens, "vmshellRefillAmount")
            .map_err(|_|"EXCHANGE_ADMIN_READ")?
            .to_string(),
    })
}

/// Проверить введённый ключ владельца ExchangeVault5 сверкой с блокчейном —
/// выводит публичный ключ из введённого секретного и сравнивает с getOwnerPubkey()
/// на контракте. Ничего не отправляет в сеть, только чтение. По тому же
/// принципу, что verify_admin_key для ключа PM5 (market.rs).
pub async fn verify_exchange_key(owner_seckey_hex: &str) -> Result<bool, String> {
    if owner_seckey_hex.len() != 64 {
        return Err("Ключ должен быть 64 hex-символа".into());
    }
    let sec_bytes_vec =
        hex::decode(owner_seckey_hex).map_err(|e| format!("decode seckey: {}", e))?;
    let sec_arr: [u8; 32] = sec_bytes_vec
        .as_slice()
        .try_into()
        .map_err(|_| "Неверная длина ключа")?;
    let signing_key = SigningKey::from_bytes(&sec_arr);
    let derived_pubkey = hex::encode(signing_key.verifying_key().to_bytes());

    let tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "getOwnerPubkey",
        &[],
    )
    .await?;
    let stored = tokens
        .iter()
        .find(|t| t.name == "value0")
        .ok_or("getOwnerPubkey: нет value0 в ответе")?;
    let stored_hex = match &stored.value {
        TokenValue::Uint(u) => format!("{:0>64}", u.number.to_str_radix(16)),
        other => return Err(format!("getOwnerPubkey: неожиданный тип {:?}", other)),
    };

    Ok(derived_pubkey == stored_hex)
}

pub(crate) fn parse_address(s: &str) -> Result<MsgAddress, String> {
    let legacy = crate::blockchain::to_legacy_address(s);
    match legacy
        .parse::<MsgAddressInt>()
        .map_err(|e| format!("Неверный адрес '{}': {}", s, e))?
    {
        MsgAddressInt::AddrStd(a) => Ok(MsgAddress::AddrStd(a)),
        MsgAddressInt::AddrVar(a) => Ok(MsgAddress::AddrVar(a)),
    }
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

fn tok_bool(tokens: &[Token], name: &str) -> Result<bool, String> {
    tokens
        .iter()
        .find(|t| t.name == name)
        .ok_or_else(|| format!("Поле '{}' не найдено", name))
        .and_then(|t| match &t.value {
            TokenValue::Bool(b) => Ok(*b),
            other => Err(format!("'{}': ожидался Bool, получен {:?}", name, other)),
        })
}

/// Точная оценка газа для exchange() — по тому же принципу, что estimateXxxGas
/// в PM5 (§27.8 части 4): контракт сам считает по переданному payload, вместо
/// грубой PN-стороней оценки. Заменяет убранный в ExchangeVault5 estimateServiceFee.
async fn estimate_vault_gas(payload: &tvm_types::Cell) -> Result<u128, String> {
    let tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "estimateExchangeGas",
        &[Token::new("payload", TokenValue::Cell(payload.clone()))],
    )
    .await?;
    tok_u128(&tokens, "value0")
}

pub(crate) fn build_exchange_payload(
    from_id: u32,
    to_id: u32,
    amount_in_nano: u128,
    min_amount_out_nano: u128,
    recipient_addr: MsgAddress,
) -> Result<tvm_types::Cell, String> {
    let vault_contract = Contract::load(EXCHANGE_ABI_JSON.as_bytes())
        .map_err(|e| format!("load ExchangeVault ABI: {}", e))?;
    let exchange_func: &Function = vault_contract
        .function("exchange")
        .map_err(|e| format!("exchange func: {}", e))?;

    let payload_builder = exchange_func
        .encode_input(
            &Default::default(),
            &[
                Token::new(
                    "fromToken",
                    TokenValue::Uint(AbiUint::new(from_id as u128, 32)),
                ),
                Token::new("toToken", TokenValue::Uint(AbiUint::new(to_id as u128, 32))),
                Token::new(
                    "amountIn",
                    TokenValue::Uint(AbiUint::new(amount_in_nano, 128)),
                ),
                Token::new(
                    "minAmountOut",
                    TokenValue::Uint(AbiUint::new(min_amount_out_nano, 128)),
                ),
                Token::new("recipient", TokenValue::Address(recipient_addr)),
            ],
            true,
            None,
            None,
        )
        .map_err(|e| format!("encode exchange: {}", e))?;
    payload_builder
        .into_cell()
        .map_err(|e| format!("exchange payload cell: {}", e))
}

pub async fn get_exchange_availability(
    from_token: &str,
    to_token: &str,
    amount_in_nano: u128,
    pn_address: &str,
) -> Result<ExchangeAvailability, String> {
    let from_id = token_id(from_token)?;
    let to_id = token_id(to_token)?;
    if from_id == to_id {
        return Err("Нельзя обменять токен сам на себя".into());
    }

    let tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "getExchangeAvailability",
        &[
            Token::new(
                "fromToken",
                TokenValue::Uint(AbiUint::new(from_id as u128, 32)),
            ),
            Token::new("toToken", TokenValue::Uint(AbiUint::new(to_id as u128, 32))),
            Token::new(
                "amountIn",
                TokenValue::Uint(AbiUint::new(amount_in_nano, 128)),
            ),
        ],
    )
    .await?;

    let vmshell_fee = match parse_address(pn_address)
        .and_then(|addr| build_exchange_payload(from_id, to_id, amount_in_nano.max(1), 0, addr))
    {
        Ok(payload) => estimate_vault_gas(&payload)
            .await
            .map_err(|_| "EXCHANGE_READ")?,
        Err(_) => return Err("EXCHANGE_READ".into()),
    };
    Ok(ExchangeAvailability {
        from_token: from_token.trim().to_uppercase(),
        to_token: to_token.trim().to_uppercase(),
        amount_in_nano: amount_in_nano.to_string(),
        amount_out_nano: tok_u128(&tokens, "amountOut")?.to_string(),
        max_amount_in_nano: tok_u128(&tokens, "maxAmountIn")?.to_string(),
        available_amount_out_nano: tok_u128(&tokens, "availableAmountOut")
            ?
            .to_string(),
        can_exchange: tok_bool(&tokens, "canExchange")?,
        vmshell_fee_nano: vmshell_fee.to_string(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExchangePairConfig {
    pub from_token: String,
    pub to_token: String,
    pub enabled: bool,
    pub rate_num: String,
    pub rate_den: String,
    pub min_amount_nano: String,
    pub max_amount_nano: String,
}

/// Прочитать текущий курс/лимиты/статус направленной пары (публичный getter,
/// без прав администратора — нужен и для админ-панели, и для самого экрана обмена).
pub async fn get_exchange_pair_config(
    from_token: &str,
    to_token: &str,
) -> Result<ExchangePairConfig, String> {
    let from_id = token_id(from_token)?;
    let to_id = token_id(to_token)?;
    if from_id == to_id {
        return Err("Нельзя запросить курс токена самого на себя".into());
    }

    let tokens = run_abi_getter_generic(
        EXCHANGE_VAULT_ADDRESS,
        EXCHANGE_ABI_JSON,
        EXCHANGE_DECODE_ABI_JSON,
        "getPairConfig",
        &[
            Token::new(
                "fromToken",
                TokenValue::Uint(AbiUint::new(from_id as u128, 32)),
            ),
            Token::new("toToken", TokenValue::Uint(AbiUint::new(to_id as u128, 32))),
        ],
    )
    .await?;

    Ok(ExchangePairConfig {
        from_token: from_token.trim().to_uppercase(),
        to_token: to_token.trim().to_uppercase(),
        enabled: tok_bool(&tokens, "enabled").map_err(|_|"EXCHANGE_ADMIN_READ")?,
        rate_num: tok_u128(&tokens, "rateNum").map_err(|_|"EXCHANGE_ADMIN_READ")?.to_string(),
        rate_den: tok_u128(&tokens, "rateDen").map_err(|_|"EXCHANGE_ADMIN_READ")?.to_string(),
        min_amount_nano: tok_u128(&tokens, "minAmount").map_err(|_|"EXCHANGE_ADMIN_READ")?.to_string(),
        max_amount_nano: tok_u128(&tokens, "maxAmount").map_err(|_|"EXCHANGE_ADMIN_READ")?.to_string(),
    })
}
