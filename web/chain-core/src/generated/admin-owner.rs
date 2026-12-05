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
