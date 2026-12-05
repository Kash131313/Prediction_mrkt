//! Creation terms read from one PM5 snapshot; no guessed fees or reputation.
use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreationQuote {
    pub wallet: String,
    pub bet_token: u32,
    pub is_private: bool,
    pub wants_fee: bool,
    pub deposit_nano: String,
    pub creation_fee_nano: String,
    pub publication_half_nano: String,
    pub min_bet_nano: String,
    pub max_bet_nano: String,
    pub platform_percent: u8,
    pub creator_percent: u8,
    pub min_duration: u32,
    pub max_duration: u32,
}

pub(super) fn from_snapshot(
    wallet: &str,
    token: u32,
    private: bool,
    wants_fee: bool,
    now: u64,
    mut get: impl FnMut(&str, &[Token]) -> Result<Vec<Token>, String>,
) -> Result<CreationQuote, String> {
    token_id_str(token)?;
    let canonical = crate::blockchain::to_legacy_address(wallet);
    if !creation_receipt::same_address(wallet, &canonical) {
        return Err("Не удалось проверить кошелёк.".into());
    }
    let stats = get(
        "getCreatorStats",
        &[make_addr_token("creator", &canonical)?],
    )?;
    let reputation = tok_u32(&stats, "reputation")?;
    if tok_bool(&stats, "permanentBan")? || u64::from(tok_u32(&stats, "tempBanUntil")?) > now {
        return Err("Создание событий для этого кошелька недоступно.".into());
    }
    let mut config = |key: u32| -> Result<u128, String> {
        tok_u128(
            &get(
                "getConfig",
                &[Token::new(
                    "key",
                    TokenValue::Uint(AbiUint::new(key as u128, 32)),
                )],
            )?,
            "value0",
        )
    };
    // 10.11.2026: залог и комиссия по рангу (как в PM5 _rankOf): 0 Бронза, 1 Серебро, 2 Золото, 3 Даймонд.
    // Ключ 68 (порог Даймонда) = 0 — ранг выключен; 69/70 = 0 — как у Золота.
    let rep = u128::from(reputation);
    let diamond = config(68)?;
    let rank = if diamond > 0 && rep >= diamond {
        3
    } else if rep >= config(25)? {
        2
    } else if rep >= config(24)? {
        1
    } else {
        0
    };
    let deposit = match rank {
        3 => {
            let d = config(token_config_key(70, token))?;
            if d > 0 { d } else { config(token_config_key(3, token))? }
        }
        2 => config(token_config_key(3, token))?,
        1 => config(token_config_key(2, token))?,
        _ => config(token_config_key(1, token))?,
    };
    let fee = config(token_config_key(if private { 9 } else { 4 }, token))?;
    let min = config(token_config_key(10, token))?;
    let max = config(token_config_key(11, token))?;
    let platform = u8::try_from(config(5)?).map_err(|_| "Неверная комиссия платформы")?;
    let creator = if !private && wants_fee {
        let percent = match rank {
            3 => {
                let f = config(69)?;
                if f > 0 { f } else { config(67)? }
            }
            2 => config(67)?,
            1 => config(66)?,
            _ => config(65)?,
        };
        u8::try_from(percent).map_err(|_| "Неверная комиссия создателя")?
    } else {
        0
    };
    let min_duration = u32::try_from(config(28)?).map_err(|_| "Неверный срок события")?;
    let max_duration = u32::try_from(config(29)?).map_err(|_| "Неверный срок события")?;
    if min == 0
        || (max != 0 && max < min)
        || u16::from(platform) + u16::from(creator) > 100
        || min_duration == 0
        || max_duration < min_duration
    {
        return Err("Не удалось проверить условия создания. Обновите форму.".into());
    }
    Ok(CreationQuote {
        wallet: canonical,
        bet_token: token,
        is_private: private,
        wants_fee: !private && wants_fee,
        deposit_nano: if private {
            "0".into()
        } else {
            deposit.to_string()
        },
        creation_fee_nano: fee.to_string(),
        publication_half_nano: if private {
            (deposit / 2).to_string()
        } else {
            "0".into()
        },
        min_bet_nano: min.to_string(),
        max_bet_nano: max.to_string(),
        platform_percent: platform,
        creator_percent: creator,
        min_duration,
        max_duration,
    })
}

