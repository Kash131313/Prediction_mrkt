pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;

/**
 * ExchangeVault5
 *
 * Исправленная версия ExchangeVault (не переписана с нуля — та же
 * логика, хирургически исправлена, по тому же принципу, что и PM5):
 * - убран весь механизм `_settleServiceFee` — он проверял SHELL-комиссию
 *   ПОСЛЕ того, как обмениваемые токены уже были приняты/отправлены;
 *   при провале проверки вся операция откатывалась, но входящие ECC-токены
 *   пользователя (уже зачисленные на баланс контракта при приёме
 *   сообщения) оставались "застрявшими" без возврата и без обмена.
 * - доход платформы остаётся только в спреде курса (как и было указано
 *   в оригинальном комментарии контракта) — отдельный SHELL-слой комиссии
 *   не нужен и был единственным источником бага.
 * - добавлен механизм обновления кода без передеплоя (upgradeCode/
 *   tvm.setcode) и геттер точного расчёта газа — по аналогии с PM5.
 *
 * Separate liquidity vault for token exchange:
 * - admin configures directed pairs and limits
 * - users swap ECC tokens against vault liquidity
 * - spread is encoded directly in pair rates
 */
contract ExchangeVault5 {

    uint32 constant NACKL_ID = 1;
    uint32 constant SHELL_ID = 2;
    uint32 constant USDC_ID = 3;
    int32 constant CONFIG_PARAM_FWD_PRICES_WC = 25;

    // См. пояснение в PredictionMarketV5.sol: реальная цена газа на Acki Nacki
    // не совпадает с формулой сети (config param 21) — завышала стоимость
    // в ~9.5 раза. Используем откалиброванную по реальным транзакциям константу.
    uint64 constant CALIBRATED_GAS_PRICE_NANO = 120;

    // Откалибровано предварительно (08.07.2026) по разбору кода exchange()
    // (сопоставимо по весу с buyBet в PM5) — не по реальному gas_used.
    // Уточнить через upgradeCode() после первого реального теста, сверив
    // с фактическим gas_used из GraphQL (см. .claude/skills/deploy-contract).
    uint64 constant EST_GAS_EXCHANGE = 1_200_000;

    uint32 constant CFG_PAUSED = 1;
    uint32 constant CFG_REVENUE_ADDRESS = 2;
    uint32 constant CFG_PAIR_ENABLED_BASE = 10_000;
    uint32 constant CFG_PAIR_MIN_BASE = 20_000;
    uint32 constant CFG_PAIR_MAX_BASE = 30_000;
    uint32 constant CFG_PAIR_RATE_NUM_BASE = 40_000;
    uint32 constant CFG_PAIR_RATE_DEN_BASE = 50_000;
    uint32 constant CFG_VMSHELL_REFILL_THRESHOLD = 5;
    uint32 constant CFG_VMSHELL_REFILL_AMOUNT = 6;

    uint256 static _ownerPubkey;

    struct PairConfig {
        bool enabled;
        uint128 rateNum;
        uint128 rateDen;
        uint128 minAmount;
        uint128 maxAmount;
    }

    struct FwdPrices {
        uint64 lumpPrice;
        uint64 bitPrice;
        uint64 cellPrice;
    }

    address public predictionMarket;
    address public revenueAddress;
    bool public paused;
    uint64 public totalExchanges;
    uint64 public vmshellRefillThreshold;
    uint64 public vmshellRefillAmount;

    // Счётчик версии кода. Увеличивается при каждом успешном upgradeCode(),
    // чтобы можно было подтвердить, что обновление реально применилось.
    uint32 public codeVersion;

    mapping(uint32 => PairConfig) public pairConfigs;
    mapping(uint32 => uint128) public poolBalances;
    mapping(uint32 => uint128) public volumeInByToken;
    mapping(uint32 => uint128) public volumeOutByToken;

    event ConfigChanged(uint32 key, uint256 oldValue, uint256 newValue, uint256 changedBy, uint32 ts);
    event LiquidityDeposited(uint32 tokenId, uint128 amount, uint128 newBalance);
    event LiquidityWithdrawn(address dest, uint32 tokenId, uint128 amount, uint128 newBalance);
    event PairConfigured(
        uint32 pairKey,
        uint32 fromToken,
        uint32 toToken,
        bool enabled,
        uint128 rateNum,
        uint128 rateDen,
        uint128 minAmount,
        uint128 maxAmount
    );
    event ExchangePerformed(
        address user,
        address recipient,
        uint32 fromToken,
        uint32 toToken,
        uint128 amountIn,
        uint128 amountOut
    );
    event RevenueAddressChanged(address oldValue, address newValue);
    event PausedChanged(bool oldValue, bool newValue);
    event CodeUpgraded(uint32 newVersion);

    modifier onlyOwner() {
        require(msg.pubkey() == _ownerPubkey, 100);
        _;
    }

    constructor(address _predictionMarket, address _revenueAddress, uint64 shellAmount) {
        gosh.cnvrtshellq(shellAmount);
        require(_predictionMarket != address(0), 131);
        require(_revenueAddress != address(0), 101);
        require(msg.sender == _predictionMarket, 132);
        require(_ownerPubkey != 0, 133);
        tvm.accept();
        predictionMarket = _predictionMarket;
        revenueAddress = _revenueAddress;
        vmshellRefillThreshold = 5_000_000_000;
        vmshellRefillAmount = 20_000_000_000;
        codeVersion = 1;
    }

    receive() external {
    }

    fallback() external {
    }

    // Обновление кода контракта на месте (адрес, баланс и ликвидность
    // сохраняются).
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
        // Долить газ до начала работы: если баланс на нуле, сам апгрейд
        // выполниться не сможет. Здесь — в начале, а не в конце, потому что
        // onCodeUpgrade завершает выполнение и до конца функции дело не дойдёт.
        getTokens();
        // ФОРМАТ ЯЧЕЙКИ (контракт между версиями — менять только осознанно):
        //   1)  uint256 tvm.pubkey()  — ключ контракта для проверки подписей
        //   2)  uint256 _ownerPubkey
        //   3)  address predictionMarket
        //   4)  address revenueAddress
        //   5)  bool    paused
        //   6)  uint64  totalExchanges
        //   7)  uint64  vmshellRefillThreshold
        //   8)  uint64  vmshellRefillAmount
        //   9)  uint32  codeVersion
        //   10) mapping(uint32 => PairConfig) pairConfigs
        //   11) mapping(uint32 => uint128)    poolBalances
        //   12) mapping(uint32 => uint128)    volumeInByToken
        //   13) mapping(uint32 => uint128)    volumeOutByToken
        //
        // Перечислены ВСЕ переменные состояния (сверено с секцией fields в
        // ExchangeVault5.abi.json). tvm.resetStorage() в новом коде обнулит
        // и static-переменную _ownerPubkey тоже — без неё контракт потеряет
        // владельца. tvm.pubkey() добавлен как страховка: официальный пример
        // его не восстанавливает, но цена ошибки — мёртвый контракт.
        TvmCell state = abi.encode(
            tvm.pubkey(),
            _ownerPubkey,
            predictionMarket,
            revenueAddress,
            paused,
            totalExchanges,
            vmshellRefillThreshold,
            vmshellRefillAmount,
            codeVersion,
            pairConfigs,
            poolBalances,
            volumeInByToken,
            volumeOutByToken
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
            address market,
            address revenue,
            bool wasPaused,
            uint64 exchangesCount,
            uint64 refillThreshold,
            uint64 refillAmount,
            uint32 oldVersion,
            mapping(uint32 => PairConfig) pairs,
            mapping(uint32 => uint128) pools,
            mapping(uint32 => uint128) volIn,
            mapping(uint32 => uint128) volOut
        ) = abi.decode(state, (
            uint256, uint256, address, address, bool, uint64, uint64, uint64, uint32,
            mapping(uint32 => PairConfig),
            mapping(uint32 => uint128),
            mapping(uint32 => uint128),
            mapping(uint32 => uint128)
        ));
        // Ключ контракта восстанавливаем первым: без него внешние сообщения
        // перестанут проходить проверку подписи и контракт станет мёртвым.
        tvm.setPubkey(contractPubkey);
        _ownerPubkey = ownerPubkey;
        predictionMarket = market;
        revenueAddress = revenue;
        paused = wasPaused;
        totalExchanges = exchangesCount;
        vmshellRefillThreshold = refillThreshold;
        vmshellRefillAmount = refillAmount;
        pairConfigs = pairs;
        poolBalances = pools;
        volumeInByToken = volIn;
        volumeOutByToken = volOut;
        codeVersion = oldVersion + 1;
        emit CodeUpgraded(codeVersion);
    }

    function getCodeVersion() external view returns (uint32) {
        return codeVersion;
    }

    function getVersion() external pure returns (uint32) {
        return 5;
    }

    function getVersionName() external pure returns (string) {
        return "ExchangeVault5";
    }

    function setRevenueAddress(address newRevenueAddress) external onlyOwner {
        tvm.accept();
        require(newRevenueAddress != address(0), 102);
        address oldValue = revenueAddress;
        revenueAddress = newRevenueAddress;
        emit RevenueAddressChanged(oldValue, newRevenueAddress);
    
        getTokens();

    }

    function setPaused(bool value) external onlyOwner {
        tvm.accept();
        bool oldValue = paused;
        paused = value;
        emit PausedChanged(oldValue, value);
        emit ConfigChanged(
            CFG_PAUSED,
            oldValue ? 1 : 0,
            value ? 1 : 0,
            tvm.pubkey(),
            uint32(block.timestamp)
        );
    
        getTokens();

    }

    function setVmshellRefill(uint64 threshold, uint64 amount) external onlyOwner {
        tvm.accept();
        require(threshold > 0 && amount > 0, 138);
        require(threshold <= 1_000_000_000_000 && amount <= 1_000_000_000_000, 139);
        uint64 oldThreshold = vmshellRefillThreshold;
        uint64 oldAmount = vmshellRefillAmount;
        vmshellRefillThreshold = threshold;
        vmshellRefillAmount = amount;
        emit ConfigChanged(CFG_VMSHELL_REFILL_THRESHOLD, oldThreshold, threshold, tvm.pubkey(), uint32(block.timestamp));
        emit ConfigChanged(CFG_VMSHELL_REFILL_AMOUNT, oldAmount, amount, tvm.pubkey(), uint32(block.timestamp));
    
        getTokens();

    }

    function setRate(
        uint32 fromToken,
        uint32 toToken,
        uint128 rateNum,
        uint128 rateDen
    ) external onlyOwner {
        tvm.accept();
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 103);
        require(fromToken != toToken, 104);
        require(rateNum > 0 && rateDen > 0, 105);
        uint32 pairKey = _pairKey(fromToken, toToken);
        PairConfig cfg = pairConfigs[pairKey];
        uint128 oldNum = cfg.rateNum;
        uint128 oldDen = cfg.rateDen;
        cfg.rateNum = rateNum;
        cfg.rateDen = rateDen;
        pairConfigs[pairKey] = cfg;
        emit PairConfigured(pairKey, fromToken, toToken, cfg.enabled, cfg.rateNum, cfg.rateDen, cfg.minAmount, cfg.maxAmount);
        emit ConfigChanged(CFG_PAIR_RATE_NUM_BASE + pairKey, oldNum, rateNum, tvm.pubkey(), uint32(block.timestamp));
        emit ConfigChanged(CFG_PAIR_RATE_DEN_BASE + pairKey, oldDen, rateDen, tvm.pubkey(), uint32(block.timestamp));
    
        getTokens();

    }

    function setPairLimits(
        uint32 fromToken,
        uint32 toToken,
        uint128 minAmount,
        uint128 maxAmount
    ) external onlyOwner {
        tvm.accept();
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 106);
        require(fromToken != toToken, 107);
        require(maxAmount == 0 || maxAmount >= minAmount, 108);
        uint32 pairKey = _pairKey(fromToken, toToken);
        PairConfig cfg = pairConfigs[pairKey];
        uint128 oldMin = cfg.minAmount;
        uint128 oldMax = cfg.maxAmount;
        cfg.minAmount = minAmount;
        cfg.maxAmount = maxAmount;
        pairConfigs[pairKey] = cfg;
        emit PairConfigured(pairKey, fromToken, toToken, cfg.enabled, cfg.rateNum, cfg.rateDen, cfg.minAmount, cfg.maxAmount);
        emit ConfigChanged(CFG_PAIR_MIN_BASE + pairKey, oldMin, minAmount, tvm.pubkey(), uint32(block.timestamp));
        emit ConfigChanged(CFG_PAIR_MAX_BASE + pairKey, oldMax, maxAmount, tvm.pubkey(), uint32(block.timestamp));
    
        getTokens();

    }

    function setPairEnabled(
        uint32 fromToken,
        uint32 toToken,
        bool enabled
    ) external onlyOwner {
        tvm.accept();
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 109);
        require(fromToken != toToken, 110);
        uint32 pairKey = _pairKey(fromToken, toToken);
        PairConfig cfg = pairConfigs[pairKey];
        if (enabled) {
            require(cfg.rateNum > 0 && cfg.rateDen > 0, 140);
        }
        bool oldValue = cfg.enabled;
        cfg.enabled = enabled;
        pairConfigs[pairKey] = cfg;
        emit PairConfigured(pairKey, fromToken, toToken, cfg.enabled, cfg.rateNum, cfg.rateDen, cfg.minAmount, cfg.maxAmount);
        emit ConfigChanged(
            CFG_PAIR_ENABLED_BASE + pairKey,
            oldValue ? 1 : 0,
            enabled ? 1 : 0,
            tvm.pubkey(),
            uint32(block.timestamp)
        );
    
        getTokens();

    }

    function deposit(uint32 tokenId, uint128 amount) external onlyOwner {
        tvm.accept();
        require(_isSupportedToken(tokenId), 111);
        require(amount > 0, 112);
        uint128 actualBalance = uint128(address(this).currencies[tokenId]);
        require(actualBalance >= poolBalances[tokenId] + amount, 113);
        poolBalances[tokenId] += amount;
        emit LiquidityDeposited(tokenId, amount, poolBalances[tokenId]);
    
        getTokens();

    }

    function syncExcessLiquidity(uint32 tokenId) external onlyOwner {
        tvm.accept();
        require(_isSupportedToken(tokenId), 141);
        uint128 actualBalance = uint128(address(this).currencies[tokenId]);
        require(actualBalance > poolBalances[tokenId], 142);
        uint128 amount = actualBalance - poolBalances[tokenId];
        poolBalances[tokenId] = actualBalance;
        emit LiquidityDeposited(tokenId, amount, actualBalance);
    
        getTokens();

    }

    function withdraw(
        address dest,
        uint32 tokenId,
        uint128 amount
    ) external onlyOwner {
        tvm.accept();
        require(dest != address(0), 114);
        require(_isSupportedToken(tokenId), 115);
        require(amount > 0, 116);
        require(poolBalances[tokenId] >= amount, 117);
        require(uint128(address(this).currencies[tokenId]) >= amount, 143);
        poolBalances[tokenId] -= amount;
        mapping(uint32 => varuint32) cc;
        cc[tokenId] = varuint32(amount);
        dest.transfer(0, false, 1, TvmCell(), cc);
        emit LiquidityWithdrawn(dest, tokenId, amount, poolBalances[tokenId]);
    
        getTokens();

    }

    function exchange(
        uint32 fromToken,
        uint32 toToken,
        uint128 amountIn,
        uint128 minAmountOut,
        address recipient
    ) external {
        // Заплатка B (12.07.2026, PM5_GAS_TEST_LOG.md) — tvm.accept() перенесён
        // на первую строку (раньше стоял после ~10 проверок ниже, тот же баг,
        // что чинили в PM5.sol: при маленьком value газ заканчивался на
        // require-проверках, не доходя до accept() — exit_code -14).
        tvm.accept();
        require(!paused, 118);
        require(recipient != address(0) && recipient != address(this), 119);
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 120);
        require(fromToken != toToken, 121);
        require(amountIn > 0, 122);
        require(!_hasUnexpectedCurrencies(fromToken), 149);

        uint32 pairKey = _pairKey(fromToken, toToken);
        PairConfig cfg = pairConfigs[pairKey];
        require(cfg.enabled, 123);
        require(cfg.rateNum > 0 && cfg.rateDen > 0, 124);
        require(amountIn >= cfg.minAmount, 125);
        require(cfg.maxAmount == 0 || amountIn <= cfg.maxAmount, 126);

        uint128 sent = uint128(msg.currencies[fromToken]);
        if (fromToken == SHELL_ID) {
            require(sent >= amountIn, 127);
        } else {
            require(sent == amountIn, 127);
        }

        uint128 amountOut = _estimateAmountOut(cfg, amountIn);
        require(amountOut > 0, 128);
        require(amountOut >= minAmountOut, 129);
        require(poolBalances[toToken] >= amountOut, 130);
        require(uint128(address(this).currencies[toToken]) >= amountOut, 150);

        poolBalances[fromToken] += amountIn;
        poolBalances[toToken] -= amountOut;
        volumeInByToken[fromToken] += amountIn;
        volumeOutByToken[toToken] += amountOut;
        totalExchanges += 1;

        mapping(uint32 => varuint32) cc;
        cc[toToken] = varuint32(amountOut);
        recipient.transfer(0, false, 1, TvmCell(), cc);

        // Возврат лишнего — раньше "лишний" SHELL/остаток трактовался как
        // компенсация за SHELL-комиссию (_settleServiceFee, убран). Теперь
        // комиссии нет вообще, поэтому всё лишнее просто возвращается
        // отправителю, а не удерживается контрактом.
        if (fromToken == SHELL_ID && sent > amountIn) {
            _sendShell(msg.sender, sent - amountIn);
        }
        if (fromToken != SHELL_ID) {
            uint128 extraShell = uint128(msg.currencies[SHELL_ID]);
            if (extraShell > 0) {
                _sendShell(msg.sender, extraShell);
            }
        }

        emit ExchangePerformed(msg.sender, recipient, fromToken, toToken, amountIn, amountOut);
        getTokens();
    }

    function estimateExchange(
        uint32 fromToken,
        uint32 toToken,
        uint128 amountIn
    ) external view returns (uint128) {
        PairConfig cfg = pairConfigs[_pairKey(fromToken, toToken)];
        if (!cfg.enabled || cfg.rateNum == 0 || cfg.rateDen == 0) {
            return 0;
        }
        return _estimateAmountOut(cfg, amountIn);
    }

    function getMaximumExchangeInput(
        uint32 fromToken,
        uint32 toToken
    ) external view returns (uint128 maxAmountIn, uint128 availableAmountOut) {
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 151);
        require(fromToken != toToken, 152);
        PairConfig cfg = pairConfigs[_pairKey(fromToken, toToken)];
        if (!cfg.enabled || cfg.rateNum == 0 || cfg.rateDen == 0 || paused) {
            return (0, 0);
        }

        availableAmountOut = _availableLiquidity(toToken);
        maxAmountIn = _maxInputForLiquidity(cfg, availableAmountOut);
        if (cfg.maxAmount > 0 && maxAmountIn > cfg.maxAmount) {
            maxAmountIn = cfg.maxAmount;
        }
        if (maxAmountIn < cfg.minAmount) {
            maxAmountIn = 0;
        }
    }

    function getExchangeAvailability(
        uint32 fromToken,
        uint32 toToken,
        uint128 amountIn
    ) external view returns (
        uint128 amountOut,
        uint128 maxAmountIn,
        uint128 availableAmountOut,
        bool canExchange
    ) {
        require(_isSupportedToken(fromToken) && _isSupportedToken(toToken), 153);
        require(fromToken != toToken, 154);
        PairConfig cfg = pairConfigs[_pairKey(fromToken, toToken)];
        if (!cfg.enabled || cfg.rateNum == 0 || cfg.rateDen == 0 || paused) {
            return (0, 0, 0, false);
        }

        availableAmountOut = _availableLiquidity(toToken);
        maxAmountIn = _maxInputForLiquidity(cfg, availableAmountOut);
        if (cfg.maxAmount > 0 && maxAmountIn > cfg.maxAmount) {
            maxAmountIn = cfg.maxAmount;
        }
        if (maxAmountIn < cfg.minAmount) {
            maxAmountIn = 0;
        }

        amountOut = _estimateAmountOut(cfg, amountIn);
        canExchange = amountIn > 0 && amountIn >= cfg.minAmount &&
            maxAmountIn > 0 && amountIn <= maxAmountIn &&
            amountOut > 0 && amountOut <= availableAmountOut;
    }

    function getPairConfig(uint32 fromToken, uint32 toToken)
        external
        view
        returns (
            bool enabled,
            uint128 rateNum,
            uint128 rateDen,
            uint128 minAmount,
            uint128 maxAmount
        )
    {
        PairConfig cfg = pairConfigs[_pairKey(fromToken, toToken)];
        return (cfg.enabled, cfg.rateNum, cfg.rateDen, cfg.minAmount, cfg.maxAmount);
    }

    function getPoolBalance(uint32 tokenId) external view returns (uint128) {
        require(_isSupportedToken(tokenId), 144);
        return poolBalances[tokenId];
    }

    function getActualBalance(uint32 tokenId) external view returns (uint128) {
        require(_isSupportedToken(tokenId), 145);
        return uint128(address(this).currencies[tokenId]);
    }

    // Точный расчёт суммы для value перед вызовом exchange — вместо того
    // чтобы гадать, клиент вызывает этот геттер и отправляет ровно то,
    // что он вернул (+ небольшой запас 10-15%).
    function estimateExchangeGas(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_EXCHANGE) + _estimateFwdFee(payload);
    }

    // Универсальный расчёт для функций без своего именованного геттера.
    function estimateActionCost(uint64 gasUnits, TvmCell payload) external pure returns (uint128) {
        return _gasToNative(gasUnits) + _estimateFwdFee(payload);
    }

    function _estimateAmountOut(PairConfig cfg, uint128 amountIn) private pure returns (uint128) {
        uint256 estimated = uint256(amountIn) * uint256(cfg.rateNum) / uint256(cfg.rateDen);
        require(estimated <= (uint256(1) << 128) - 1, 155);
        return uint128(estimated);
    }

    function _availableLiquidity(uint32 tokenId) private view returns (uint128) {
        uint128 tracked = poolBalances[tokenId];
        uint128 actual = uint128(address(this).currencies[tokenId]);
        return tracked < actual ? tracked : actual;
    }

    function _maxInputForLiquidity(
        PairConfig cfg,
        uint128 availableAmountOut
    ) private pure returns (uint128) {
        if (availableAmountOut == 0) {
            return 0;
        }
        uint256 maxInput = (
            (uint256(availableAmountOut) + 1) * uint256(cfg.rateDen) - 1
        ) / uint256(cfg.rateNum);
        uint256 uint128Max = (uint256(1) << 128) - 1;
        return maxInput > uint128Max ? uint128(uint128Max) : uint128(maxInput);
    }

    function getTokens() private view {
        if (address(this).balance >= vmshellRefillThreshold) {
            return;
        }
        gosh.mintshell(vmshellRefillAmount);
    }

    function _sendShell(address dest, uint128 amount) private pure {
        if (amount == 0) {
            return;
        }
        mapping(uint32 => varuint32) cc;
        cc[SHELL_ID] = varuint32(amount);
        dest.transfer(0, false, 1, TvmCell(), cc);
    }

    function _loadFwdPrices() private pure returns (FwdPrices) {
        optional(TvmCell) cfgOpt = tvm.rawConfigParam(CONFIG_PARAM_FWD_PRICES_WC);
        require(cfgOpt.hasValue(), 148);
        TvmSlice s = cfgOpt.get().toSlice();
        s.load(uint8);
        uint64 lump = s.load(uint64);
        uint64 bit = s.load(uint64);
        uint64 cell = s.load(uint64);
        return FwdPrices(lump, bit, cell);
    }

    function _gasToNative(uint64 gasUnits) private pure returns (uint128) {
        return uint128(gasUnits) * uint128(CALIBRATED_GAS_PRICE_NANO);
    }

    function _estimateFwdFee(TvmCell body) private pure returns (uint128) {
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

    function _pairKey(uint32 fromToken, uint32 toToken) private pure returns (uint32) {
        return fromToken * 100 + toToken;
    }

    function _isSupportedToken(uint32 tokenId) private pure returns (bool) {
        return tokenId == NACKL_ID || tokenId == SHELL_ID || tokenId == USDC_ID;
    }

    function _hasUnexpectedCurrencies(uint32 fromToken) private view returns (bool) {
        if (fromToken != NACKL_ID && uint128(msg.currencies[NACKL_ID]) > 0) {
            return true;
        }
        if (fromToken != USDC_ID && uint128(msg.currencies[USDC_ID]) > 0) {
            return true;
        }
        return false;
    }

    // Смена владельца контракта (09.07.2026) — чтобы использовать тот же
    // ключ, что и админ-панель PM5, вместо отдельного ключа обменника,
    // заданного один раз при деплое. Внесено через upgradeCode.
    function setOwnerPubkey(uint256 newOwnerPubkey) external onlyOwner {
        tvm.accept();
        require(newOwnerPubkey != 0, 156);
        uint256 oldValue = _ownerPubkey;
        _ownerPubkey = newOwnerPubkey;
        emit ConfigChanged(0, oldValue, newOwnerPubkey, tvm.pubkey(), uint32(block.timestamp));
            getTokens();
    }

    function getOwnerPubkey() external view returns (uint256) {
        return _ownerPubkey;
    }
}
