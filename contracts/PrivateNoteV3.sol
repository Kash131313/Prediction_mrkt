pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;

/**
 * PrivateNoteV3
 *
 * New proxy wallet for PM3:
 * - wallet name is bound to address through static state
 * - incoming SHELL is no longer auto-converted in receive()/fallback()
 * - owner can explicitly convert SHELL -> VMSHELL when needed
 * - dynamic gas helpers read live network prices from TVM config
 */
contract PrivateNoteV3 {

    uint32 constant NACKL_ID = 1;
    uint32 constant SHELL_ID = 2;
    uint32 constant USDC_ID = 3;
    int32 constant CONFIG_PARAM_FWD_PRICES_WC = 25;
    uint64 constant EST_GAS_ENTRY = 50_000;
    uint64 constant EST_GAS_BATCH_RECIPIENT = 20_000;
    // См. пояснение в PredictionMarketV5.sol: реальная цена газа на Acki Nacki
    // не совпадает с формулой сети (config param 21) — завышала стоимость
    // в ~9.5 раза. Используем откалиброванную по реальным транзакциям константу.
    uint64 constant CALIBRATED_GAS_PRICE_NANO = 120;

    // Автопополнение газа из общего запаса DAPP (контракт DappConfig).
    // Официальный паттерн getTokens() из dev.ackinacki.com: любой контракт
    // с тем же Dapp ID может брать оттуда через gosh.mintshell. Так же
    // устроены PredictionMarketV5 и ExchangeVault5.
    //
    // Намеренно КОНСТАНТЫ, а не переменные состояния: константы живут в коде
    // и не занимают хранилище, поэтому будущие upgradeCode этого кошелька
    // остаются в безопасной категории «меняется только логика».
    //
    // Keep a whole-operation buffer, including the app's 100-recipient batches.
    // Minting is an action, not an immediate compute-phase balance increase:
    // queue it BEFORE outbound transfers. Constructor/upgrade bootstrap the
    // buffer for the NEXT signed operation without spending user ECC tokens.
    uint128 constant VMSHELL_REFILL_THRESHOLD = 1_000_000_000;
    uint64  constant VMSHELL_REFILL_AMOUNT    = 1_000_000_000;

    uint256 static _ownerPubkey;
    uint256 static _walletNameHash;

    address public predictionMarket;

    // Счётчик версии кода. Увеличивается при каждом успешном upgradeCode(),
    // чтобы можно было подтвердить, что обновление реально применилось.
    uint32 public codeVersion;

    event MessageExecuted(address dest, uint128 value, bool bounce);
    event TokenWithdrawn(address dest, uint32 tokenId, uint128 amount);
    event BatchTokenWithdrawn(uint32 tokenId, uint128 amountEach, uint16 recipientCount, uint128 totalAmount);
    event BatchNativeTransferred(uint128 amountEach, uint16 recipientCount, uint128 totalAmount);
    event ShellConverted(uint64 shellAmount);
    event CodeUpgraded(uint32 newVersion);

    struct FwdPrices {
        uint64 lumpPrice;
        uint64 bitPrice;
        uint64 cellPrice;
    }

    modifier onlyOwner() {
        require(msg.pubkey() == _ownerPubkey, 100);
        _;
    }

    // Queue the shared-app refill before spending. No SHELL conversion here.
    function getTokens() private view {
        if (address(this).balance >= VMSHELL_REFILL_THRESHOLD) {
            return;
        }
        gosh.mintshell(VMSHELL_REFILL_AMOUNT);
    }

    constructor(address _predictionMarket, uint64 shellAmount, string walletName) {
        require(_predictionMarket != address(0), 101);
        require(msg.sender == _predictionMarket, 106);
        require(_ownerPubkey != 0, 107);
        require(_walletNameHash != 0, 108);
        require(bytes(walletName).length >= 3 && bytes(walletName).length <= 32, 114);
        require(sha256(walletName) == _walletNameHash, 115);
        gosh.cnvrtshellq(shellAmount);
        tvm.accept();
        predictionMarket = _predictionMarket;
        codeVersion = 1;
        getTokens();
    }

    receive() external {
    }

    fallback() external {
    }

    // Обновление кода контракта на месте (адрес, баланс и токены сохраняются).
    //
    // ⚠️ Комментарий предыдущей версии здесь утверждал, что «новые переменные
    // можно дописывать в конец». Это было НЕВЕРНО и 31.07.2026 стоило проекту
    // контракта PM5: при изменении набора переменных состояния контракт
    // перестаёт принимать вообще любые сообщения — включая попытку отката.
    //
    // Официальное правило (gosh-sh/TVM-Solidity-Compiler, API.md, раздел
    // onCodeUpgrade): если набор переменных состояния изменился в новой
    // версии — должен вызываться tvm.resetStorage(). Здесь реализован
    // штатный паттерн из той же документации: всё состояние упаковывается
    // в одну ячейку и передаётся новому коду, а тот сбрасывает хранилище
    // и раскладывает значения обратно уже по своей раскладке.
    //
    // Механизм обязан существовать ЗАРАНЕЕ: вызвать onCodeUpgrade должен
    // именно СТАРЫЙ, уже развёрнутый код. Задним числом, когда
    // несовместимость уже возникла, добавить его невозможно.
    function upgradeCode(TvmCell newcode) external onlyOwner {
        tvm.accept();
        // ФОРМАТ ЯЧЕЙКИ (контракт между версиями — менять только осознанно):
        //   1) uint256 tvm.pubkey()   — ключ контракта для проверки подписей
        //   2) uint256 _ownerPubkey   — владелец кошелька
        //   3) uint256 _walletNameHash
        //   4) address predictionMarket
        //   5) uint32  codeVersion
        //
        // Пакуем ВСЕ переменные состояния, включая static: tvm.resetStorage()
        // в новом коде обнулит и их тоже, а без _ownerPubkey кошелёк навсегда
        // потеряет владельца и станет неуправляемым.
        //
        // tvm.pubkey() добавлен намеренно, как страховка. Официальный пример
        // (everx-labs/samples, 12_NewVersion.sol) его не восстанавливает, и,
        // судя по тому, что тот пример рабочий, сброс служебные переменные
        // компилятора не трогает. Но проверить это напрямую нельзя, а цена
        // ошибки — кошелёк без владельца. Если сброс ключ не трогает,
        // присвоение того же значения ничего не меняет.
        TvmCell state = abi.encode(
            tvm.pubkey(),
            _ownerPubkey,
            _walletNameHash,
            predictionMarket,
            codeVersion
        );
        tvm.setcode(newcode);
        tvm.setCurrentCode(newcode);
        // Выполнится уже НОВЫМ кодом. Ничего после этого вызова не исполнится:
        // onCodeUpgrade неявно вызывает tvm.commit() и завершает выполнение
        // с кодом 0 — поэтому счётчик версии увеличивается внутри него.
        onCodeUpgrade(state);
    }

    // Приёмник состояния при обновлении кода.
    //
    // functionID(2) зафиксирован намеренно (рекомендация API.md): старый код
    // вызывает эту функцию по идентификатору, поэтому он не должен меняться
    // между версиями — иначе старый код её не найдёт.
    //
    // Ровно один аргумент TvmCell — тоже намеренно: состав данных внутри
    // ячейки можно менять свободно от версии к версии, а сама сигнатура
    // остаётся неизменной навсегда.
    function onCodeUpgrade(TvmCell state) private functionID(2) {
        // Сбрасываем хранилище безусловно: так шаг работает одинаково и когда
        // раскладка изменилась, и когда осталась прежней. Все значения ниже
        // восстанавливаются явно, поэтому сброс ничего не теряет.
        tvm.resetStorage();
        (
            uint256 contractPubkey,
            uint256 ownerPubkey,
            uint256 walletNameHash,
            address market,
            uint32 oldVersion
        ) = abi.decode(state, (uint256, uint256, uint256, address, uint32));
        // Восстанавливаем ключ контракта первым: без него внешние сообщения
        // перестанут проходить проверку подписи и кошелёк станет мёртвым.
        tvm.setPubkey(contractPubkey);
        _ownerPubkey = ownerPubkey;
        _walletNameHash = walletNameHash;
        predictionMarket = market;
        codeVersion = oldVersion + 1;
        getTokens();
        emit CodeUpgraded(codeVersion);
    }

    function getCodeVersion() external view returns (uint32) {
        return codeVersion;
    }

    function execute(
        address dest,
        uint128 value,
        TvmCell payload,
        bool bounce,
        mapping(uint32 => varuint32) cc
    ) external onlyOwner {
        require(dest != address(0), 102);
        uint128 fwdValue = value > 0 ? value : _estimateFwdFee(payload);
        require(fwdValue < address(this).balance, 109);
        tvm.accept();
        getTokens();
        dest.transfer({
            value: varuint16(fwdValue),
            bounce: bounce,
            flag: 1,
            body: payload,
            currencies: cc
        });
        emit MessageExecuted(dest, fwdValue, bounce);
    }

    function withdraw(
        address dest,
        uint32 tokenId,
        uint128 amount
    ) external onlyOwner {
        require(dest != address(0), 103);
        require(amount > 0, 104);
        require(tokenId == NACKL_ID || tokenId == SHELL_ID || tokenId == USDC_ID, 110);
        require(uint128(address(this).currencies[tokenId]) >= amount, 111);
        tvm.accept();
        getTokens();
        mapping(uint32 => varuint32) cc;
        cc[tokenId] = varuint32(amount);
        dest.transfer(0, false, 1, TvmCell(), cc);
        emit TokenWithdrawn(dest, tokenId, amount);
    }

    function batchWithdraw(
        address[] recipients,
        uint32 tokenId,
        uint128 amountEach
    ) external onlyOwner {
        tvm.accept();
        getTokens();
        require(recipients.length > 0 && recipients.length <= 0xFFFF, 116);
        require(amountEach > 0, 117);
        require(tokenId == NACKL_ID || tokenId == SHELL_ID || tokenId == USDC_ID, 118);
        uint16 count = uint16(recipients.length);
        uint256 totalWide = uint256(amountEach) * uint256(count);
        require(totalWide <= (uint256(1) << 128) - 1, 119);
        uint128 totalAmount = uint128(totalWide);
        require(uint128(address(this).currencies[tokenId]) >= totalAmount, 120);
        for (uint16 i = 0; i < count; i++) {
            require(recipients[i] != address(0) && recipients[i] != address(this), 121);
        }

        for (uint16 i = 0; i < count; i++) {
            mapping(uint32 => varuint32) cc;
            cc[tokenId] = varuint32(amountEach);
            recipients[i].transfer(0, false, 1, TvmCell(), cc);
        }
        emit BatchTokenWithdrawn(tokenId, amountEach, count, totalAmount);
    }

    function batchTransferNative(
        address[] recipients,
        uint128 amountEach
    ) external onlyOwner {
        tvm.accept();
        getTokens();
        require(recipients.length > 0 && recipients.length <= 0xFFFF, 122);
        require(amountEach > 0, 123);
        uint16 count = uint16(recipients.length);
        uint256 totalWide = uint256(amountEach) * uint256(count);
        require(totalWide <= (uint256(1) << 128) - 1, 124);
        uint128 totalAmount = uint128(totalWide);
        uint256 forwardFees = uint256(count) * uint256(_estimateFwdFee(TvmCell()));
        require(uint256(totalAmount) + forwardFees < uint256(address(this).balance), 125);
        for (uint16 i = 0; i < count; i++) {
            require(recipients[i] != address(0) && recipients[i] != address(this), 126);
        }

        for (uint16 i = 0; i < count; i++) {
            recipients[i].transfer({
                value: varuint16(amountEach),
                bounce: false,
                flag: 1,
                body: TvmCell()
            });
        }
        emit BatchNativeTransferred(amountEach, count, totalAmount);
    }

    function exchangeToken(uint64 shellAmount) external onlyOwner {
        require(shellAmount > 0, 105);
        require(uint128(address(this).currencies[SHELL_ID]) >= uint128(shellAmount), 112);
        tvm.accept();
        getTokens();
        gosh.cnvrtshellq(shellAmount);
        emit ShellConverted(shellAmount);
    }

    function estimateExecuteGas(TvmCell payload) external view returns (uint128) {
        uint128 ownGas = _gasToNative(EST_GAS_ENTRY);
        uint128 fwdFee = _estimateFwdFee(payload);
        return ownGas + fwdFee;
    }

    function estimateForwardValue(TvmCell payload) external view returns (uint128) {
        return _estimateFwdFee(payload);
    }

    function estimateWithdrawGas() external view returns (uint128) {
        return _gasToNative(EST_GAS_ENTRY) + _estimateFwdFee(TvmCell());
    }

    function estimateBatchTransferGas(uint16 recipientCount) external view returns (uint128) {
        require(recipientCount > 0, 127);
        uint64 gasUnits = EST_GAS_ENTRY + uint64(recipientCount) * EST_GAS_BATCH_RECIPIENT;
        return _gasToNative(gasUnits) + uint128(recipientCount) * _estimateFwdFee(TvmCell());
    }

    function estimateExchangeGas() external view returns (uint128) {
        return _gasToNative(EST_GAS_ENTRY);
    }

    function getOwnerPubkey() external view returns (uint256) {
        return _ownerPubkey;
    }

    function getWalletNameHash() external view returns (uint256) {
        return _walletNameHash;
    }

    function getBalance() external view returns (uint128) {
        return address(this).balance;
    }

    function getTokenBalance(uint32 tokenId) external view returns (uint128) {
        require(tokenId == NACKL_ID || tokenId == SHELL_ID || tokenId == USDC_ID, 113);
        return uint128(address(this).currencies[tokenId]);
    }

    function getPredictionMarket() external view returns (address) {
        return predictionMarket;
    }

    function hasWalletName(string walletName) external view returns (bool) {
        return sha256(walletName) == _walletNameHash;
    }

    function _loadFwdPrices() internal pure returns (FwdPrices) {
        optional(TvmCell) cfgOpt = tvm.rawConfigParam(CONFIG_PARAM_FWD_PRICES_WC);
        require(cfgOpt.hasValue(), 201);
        TvmSlice s = cfgOpt.get().toSlice();
        s.load(uint8);
        uint64 lump = s.load(uint64);
        uint64 bit = s.load(uint64);
        uint64 cell = s.load(uint64);
        return FwdPrices(lump, bit, cell);
    }

    function _gasToNative(uint64 gasUnits) internal pure returns (uint128) {
        return uint128(gasUnits) * uint128(CALIBRATED_GAS_PRICE_NANO);
    }

    function _estimateFwdFee(TvmCell body) internal pure returns (uint128) {
        FwdPrices p = _loadFwdPrices();
        (uint cells, uint bits, ) = body.dataSize(256);
        if (cells > 0) {
            cells -= 1;
            uint rootBits = body.toSlice().bits();
            bits = bits > rootBits ? bits - rootBits : 0;
        }
        uint128 fwdData =
            uint128(cells) * uint128(p.cellPrice) +
            uint128(bits) * uint128(p.bitPrice);
        return uint128(p.lumpPrice) + uint128((fwdData + 0xFFFF) >> 16);
    }
}
