pragma ever-solidity >= 0.64.0;
pragma AbiHeader expire;
pragma AbiHeader pubkey;
import "../../contracts/PrivateNoteV3.sol";

interface IDappRootShellnet {
    function deployNewConfigCustom(optional(address) authorityAddress) external;
}

/**
 * PredictionMarketV5
 *
 * PM5 contract implementation — corrective revision of PM4:
 * - unified market root with strict per-event accounting
 * - wallet-name registry and messenger identity registry (no separate
 *   nickname — removed 08.07.2026, duplicated wallet name; see PM5.md §4.2)
 * - exactly 2 fixed outcomes per event (no variable outcome count)
 * - no SHELL service-fee mechanism (removed: proven to strand incoming ECC
 *   tokens when the fee check reverted after funds/state already changed —
 *   see PM5.md and new_apk_plan_21.5.26.md §27 for the full audit trail)
 * - most operational switches (pause/enabled flags, tx cooldown) are fixed
 *   constants instead of admin-configurable, to reduce future misconfiguration
 *   risk; remaining business parameters (deposits, bet limits, rating
 *   thresholds, secondary market fee) stay configurable via setConfig
 * - config keys are numeric because TVM mappings do not support string keys
 */
contract PredictionMarketV5Shellnet {
    address constant ROOT_DAPP_ROOT = address.makeAddrStd(0, 0x9999999999999999999999999999999999999999999999999999999999999999);

    // MarketPaymentsV1 reason codes are a permanent public protocol.
    uint8 constant PAYMENT_WIN = 1;
    uint8 constant PAYMENT_STAKE_REFUND = 2;
    uint8 constant PAYMENT_PUBLIC_REFUND = 3;
    uint8 constant PAYMENT_CREATOR_FEE = 4;
    uint8 constant PAYMENT_CREATOR_DEPOSIT = 5;
    uint8 constant PAYMENT_PUBLICATION_DEPOSIT = 6;
    uint8 constant PAYMENT_SALE = 7;
    uint8 constant PAYMENT_SALE_FEE = 8;
    uint8 constant PAYMENT_PURCHASE_CHANGE = 9;
    uint8 constant PAYMENT_PLATFORM_FEE = 10;
    uint8 constant PAYMENT_CONFISCATED_DEPOSIT = 11;
    uint8 constant PAYMENT_CREATION_FEE = 12;
    uint8 constant PAYMENT_LISTING_FEE = 13;

    uint32 constant NACKL_ID = 1;
    uint32 constant SHELL_ID = 2;
    uint32 constant USDC_ID = 3;
    int32 constant CONFIG_PARAM_FWD_PRICES_WC = 25;
    uint8 constant STATUS_OPEN = 1;
    uint8 constant STATUS_WAIT_OPPONENT = 2;
    uint8 constant STATUS_COOLING = 3;
    uint8 constant STATUS_DISPUTED = 4;
    uint8 constant STATUS_RESOLVED = 5;
    uint8 constant STATUS_CANCELLED = 6;
    uint8 constant STATUS_FROZEN = 7;

    uint8 constant REFUND_NONE = 0;
    uint8 constant REFUND_CREATOR_TIMEOUT = 1;
    uint8 constant REFUND_ADMIN_TIMEOUT = 2;
    uint8 constant REFUND_ADMIN_FORCE = 3;
    uint8 constant REFUND_INVITE_REJECT = 4;
    // REFUND_EMPTY_WINNER (5) — устарел с 31.07.2026, новыми событиями не
    // выставляется. Константа сохранена: у уже завершённых событий это значение
    // записано в storage, а контракт обновляется через upgradeCode без сброса
    // данных — переиспользовать номер 5 под другой смысл нельзя.
    uint8 constant REFUND_EMPTY_WINNER = 5;
    // Рынок не сложился: все ставки пришлись на один исход, второй пуст.
    uint8 constant REFUND_NO_MARKET = 6;

    // Ровно 2 исхода на событие — решено 07.07.2026 (PM5.md, раздел 2.3).
    uint8 constant OUTCOME_COUNT = 2;
    uint8 constant NO_OUTCOME = 255;
    uint16 constant HARD_MAX_TITLE_LENGTH = 300;
    uint16 constant HARD_MAX_CONDITIONS_LENGTH = 400;
    uint16 constant HARD_MAX_ADMIN_COMMENT_LENGTH = 200;
    uint16 constant HARD_MAX_DISPUTE_COMMENT_LENGTH = 400;
    uint16 constant HARD_MAX_OUTCOME_LENGTH = 300;
    uint16 constant HARD_MAX_CATEGORY_LENGTH = 100;
    uint16 constant HARD_MAX_SOURCE_LENGTH = 1024;

    uint32 constant CFG_DEPOSIT_LOW = 1;
    uint32 constant CFG_DEPOSIT_MID = 2;
    uint32 constant CFG_DEPOSIT_HIGH = 3;
    uint32 constant CFG_EVENT_CREATION_FEE = 4;
    uint32 constant CFG_PLATFORM_PERCENT = 5;
    uint32 constant CFG_MAX_CREATOR_PERCENT = 6;
    uint32 constant CFG_PRIVATE_BET_CREATION_FEE = 9;
    uint32 constant CFG_MIN_BET = 10;
    uint32 constant CFG_MAX_BET = 11;
    uint32 constant CFG_TIMEOUT_PERIOD = 12;
    uint32 constant CFG_COOLING_PERIOD = 13;
    uint32 constant CFG_DISPUTE_WINDOW = 14;
    uint32 constant CFG_RATING_DEFAULT = 15;
    uint32 constant CFG_RATING_BONUS_HONEST = 16;
    uint32 constant CFG_RATING_PENALTY_RESOLVE = 17;
    uint32 constant CFG_RATING_PENALTY_REFUND = 18;
    uint32 constant CFG_RATING_PENALTY_MILD = 19;
    uint32 constant CFG_RATING_PENALTY_FRAUD = 20;
    uint32 constant CFG_RATING_PENALTY_TIMEOUT = 21;
    uint32 constant CFG_RATING_MIN_CREATE = 22;
    uint32 constant CFG_RATING_THRESHOLD_BRONZE = 23;
    uint32 constant CFG_RATING_THRESHOLD_SILVER = 24;
    uint32 constant CFG_RATING_THRESHOLD_GOLD = 25;
    uint32 constant CFG_MAX_ACTIVE_EVENTS = 26;
    uint32 constant CFG_MIN_EVENT_DURATION = 28;
    uint32 constant CFG_MAX_EVENT_DURATION = 29;
    uint32 constant CFG_MAX_TITLE_LENGTH = 30;
    uint32 constant CFG_MAX_CONDITIONS_LENGTH = 31;
    // Раньше это были настраиваемые config-ключи (CFG_TX_COOLDOWN и т.п.).
    // Решение 07.07.2026 (PM5.md, раздел 2.2): заморожены в константы, чтобы
    // админ не мог случайно всё выключить неудачной настройкой. Значения
    // сохранены такими же, как были в _initDefaults() PM4.
    uint32 constant TX_COOLDOWN_SECONDS = 5;
    bool constant MARKET_PAUSED = false;
    bool constant EVENT_CREATION_ENABLED = true;
    bool constant BETTING_ENABLED = true;
    bool constant PRIVATE_BETS_ENABLED = true;
    bool constant PRIVATE_PUBLISH_ENABLED = true;
    bool constant SECONDARY_ENABLED = true;

    uint32 constant CFG_SECONDARY_LISTING_FEE = 40;
    uint32 constant CFG_SECONDARY_SALE_PERCENT = 41;
    uint32 constant CFG_MAX_OUTCOME_LENGTH = 54;
    uint32 constant CFG_MAX_CATEGORY_LENGTH = 55;
    uint32 constant CFG_MAX_SOURCE_LENGTH = 56;
    uint32 constant CFG_VMSHELL_REFILL_THRESHOLD = 57;
    uint32 constant CFG_VMSHELL_REFILL_AMOUNT = 58;
    uint32 constant CFG_AUTO_SETTLEMENT_BATCH_SIZE = 59;
    uint32 constant CFG_BATCH_TRANSFER_LIMIT = 61;
    uint32 constant CFG_PN_INITIAL_BALANCE = 63;
    uint32 constant CFG_APP_SCREENSHOTS_ENABLED = 64;
    // Комиссия создателя события больше не выбирается им вручную (было 0..CFG_MAX_CREATOR_PERCENT
    // на усмотрение создателя) — теперь это фиксированный процент, привязанный к его рангу
    // рейтинга (см. CFG_RATING_THRESHOLD_BRONZE/SILVER/GOLD). Создатель лишь решает,
    // хочет ли он вообще получать комиссию (wantsFee в createEvent) — да/нет.
    uint32 constant CFG_CREATOR_FEE_BRONZE = 65;
    uint32 constant CFG_CREATOR_FEE_SILVER = 66;
    uint32 constant CFG_CREATOR_FEE_GOLD = 67;
    // 10.11.2026: четвёртый ранг «Даймонд» и залог по рангу (без новых переменных состояния —
    // только новые ключи в существующем mapping config, обновление категории A).
    // Пока ключ не задан администратором (config.exists == false), ранг Даймонд выключен,
    // комиссия и залог Даймонда берутся как у Золота.
    uint32 constant CFG_RATING_THRESHOLD_DIAMOND = 68;
    uint32 constant CFG_CREATOR_FEE_DIAMOND = 69;
    uint32 constant CFG_DEPOSIT_DIAMOND = 70;      // денежный ключ: есть сдвиги +1000 (SHELL) / +2000 (USDC)
    uint32 constant CFG_LAST = 70;

    // 31.07.2026, Шаг 3 мультитокена (MULTITOKEN_MAP.md): денежные конфиги
    // (залоги, сборы, лимиты ставок, комиссия за листинг) нужны отдельно на
    // каждый токен — у USDC 6 знаков после запятой, у NACKL/SHELL 9, одно и то
    // же число нано означает разные суммы. Ключи 1..CFG_LAST остаются
    // значениями для NACKL как есть (обратная совместимость, ничего не
    // мигрируем). Для SHELL и USDC те же самые "базовые" ключи читаются со
    // сдвигом через _tokenConfigKey — отдельных именованных констант не
    // заводим, чтобы не плодить дублирующийся список.
    uint32 constant CFG_TOKEN_OFFSET_SHELL = 1000;
    uint32 constant CFG_TOKEN_OFFSET_USDC  = 2000;
    // Старший бит отделяет новые per-event значения от будущих общих слотов.
    // extSlots уже существует в живом контракте, поэтому второй срок события
    // добавляется без изменения набора переменных состояния и без миграции.
    // Independent control cell; no overlap with either per-event prefix.
    uint32 constant EXT_SLOT_WALLET_REGISTRAR = 0x20000001;
    uint128 constant HARD_MAX_ACTIVATION_BALANCE = 1_000_000_000_000;
    uint32 constant HARD_MAX_ACTIVATION_GAS = 150_000;

    uint32 constant EXT_SLOT_BETTING_DEADLINE_PREFIX = 0x80000000;
    // Зарезервированный залог создателя при тайм-ауте публичного события.
    // Храним его отдельно от MarketEvent: extSlots уже есть в живом контракте,
    // поэтому это изменение логики не меняет раскладку хранилища.
    uint32 constant EXT_SLOT_CREATOR_TIMEOUT_REWARD_PREFIX = 0x40000000;
    // Outcome 0 is reserved for the total stake still owned by the public event creator.
    uint8 constant CREATOR_STAKE_TOTAL_INDEX = 0;
    uint64 constant EST_GAS_PM_SEND = 100_000;
    uint64 constant EST_GAS_PM_DEPLOY = 200_000;
    // Цена газа сети (tvm.rawConfigParam(21)) на Acki Nacki не отражает
    // реальную стоимость выполнения — расчёт по официальной формуле сети
    // (двухуровневая flat_gas_price/gas_price) завышал стоимость в ~9.5 раза
    // относительно фактически списанного баланса (проверено на реальных
    // транзакциях 08.07.2026). Поэтому вместо чтения конфига сети — калибровка
    // по факту: createEvent (gas_used=2 591 073, реально списано 0.2714 VMSHELL)
    // и resolveEvent дали стабильное соотношение ~105 нановмшелл/единицу газа.
    // Взято с запасом ~15%.
    uint64 constant CALIBRATED_GAS_PRICE_NANO = 120;
    // Откалибровано 08.07.2026 по реальной тестовой транзакции createEvent
    // (gas_used = 2_701_700 на mainnet) + запас на более длинные строки
    // (title/category/sources/conditions ближе к CFG_MAX_*_LENGTH).
    uint64 constant EST_GAS_CREATE_EVENT = 3_500_000;

    // Предварительные калибровки (08.07.2026) остальных платных функций —
    // подобраны по разбору кода каждой функции (число записей в storage,
    // отправок ECC-токенов, вложенных вызовов), НЕ по реальным замерам
    // gas_used (в отличие от EST_GAS_CREATE_EVENT). По мере реального
    // тестирования каждой функции — уточнять через upgradeCode(), сверяя
    // с фактическим gas_used из GraphQL (см. .claude/skills/deploy-contract).
    uint64 constant EST_GAS_ACCEPT_INVITATION = 1_800_000;
    uint64 constant EST_GAS_REJECT_INVITATION = 500_000;
    uint64 constant EST_GAS_REQUEST_PUBLICATION = 800_000;
    uint64 constant EST_GAS_PLACE_BET = 1_800_000;
    uint64 constant EST_GAS_RESOLVE_EVENT = 1_000_000;
    uint64 constant EST_GAS_PROPOSE_PRIVATE_RESULT = 700_000;
    uint64 constant EST_GAS_CONFIRM_PRIVATE_RESULT = 1_400_000;
    uint64 constant EST_GAS_DISPUTE_PRIVATE_RESULT = 900_000;
    uint64 constant EST_GAS_FINALIZE_EVENT = 300_000;
    uint64 constant EST_GAS_OPEN_DISPUTE = 900_000;
    uint64 constant EST_GAS_TRIGGER_TIMEOUT = 1_200_000;
    uint64 constant EST_GAS_CANCEL_EVENT = 1_500_000;
    uint64 constant EST_GAS_CLAIM_POSITION_BASE = 700_000;
    uint64 constant EST_GAS_LIST_BET_FOR_SALE = 1_000_000;
    uint64 constant EST_GAS_EDIT_LISTING = 400_000;
    uint64 constant EST_GAS_CANCEL_LISTING = 700_000;
    uint64 constant EST_GAS_CLEANUP_LISTING = 700_000;
    uint64 constant EST_GAS_BUY_BET = 1_600_000;
    uint64 constant EST_GAS_SYNC_EVENT_BASE = 300_000;
    uint64 constant EST_GAS_CLAIM_WINNINGS_BASE = 300_000;
    uint64 constant EST_GAS_CLAIM_PER_POSITION = 350_000;
    uint64 constant EST_GAS_CONTINUE_SETTLEMENT_BASE = 200_000;

    // Функции выше почти все вызывают _syncEvent(), которая при срабатывании
    // тайминга (дедлайн/окончание охлаждения/окно спора истекло) запускает
    // цикл авто-расчёта выплат по ставкам события (_runAutoSettlement) —
    // это ПЕРЕМЕННАЯ часть стоимости, зависящая от числа ставок на событии,
    // а не от входных параметров функции. Отсюда — базовая + за позицию.
    uint64 constant EST_GAS_AUTOSETTLE_BASE = 60_000;
    uint64 constant EST_GAS_AUTOSETTLE_PER_POSITION = 30_000;

    uint16 constant HARD_MAX_BATCH_ACTIONS = 240;
    // Full-account TVM audit: bound settlement work separately from batch transfers.
    uint16 constant HARD_MAX_SETTLEMENT_BATCH_SIZE = 8;

    struct EventConfigSnapshot {
        uint128 eventCreationFee;
        uint128 privateBetCreationFee;
        uint128 minBet;
        uint128 maxBet;
        uint128 depositLow;
        uint128 depositMid;
        uint128 depositHigh;
        uint8 platformPercent;
        uint8 maxCreatorPercent;
        uint32 timeoutPeriod;
        uint32 coolingPeriod;
        uint32 disputeWindow;
        uint32 ratingBonusHonest;
        uint32 ratingPenaltyResolve;
        uint32 ratingPenaltyRefund;
        uint32 ratingPenaltyMild;
        uint32 ratingPenaltyFraud;
        uint32 ratingPenaltyTimeout;
        uint32 ratingMinCreate;
        uint8 maxActiveEvents;
        uint128 secondaryListingFee;
        uint8 secondarySalePercent;
    }

    struct FwdPrices {
        uint64 lumpPrice;
        uint64 bitPrice;
        uint64 cellPrice;
    }

    struct MarketEvent {
        uint64 id;
        address creator;
        address opponent;
        uint32 createdAt;
        uint32 deadline;
        uint32 resolveBy;
        uint32 coolingEnd;
        uint32 disputeExpiresAt;
        uint8 status;
        uint8 outcomeCount;
        uint8 winner;
        uint8 pendingWinner;
        uint8 creatorOutcome;
        uint8 opponentOutcome;
        uint8 creatorFeePercent;
        uint8 refundMode;
        bool isPrivate;
        bool inviteAccepted;
        bool isPublished;
        bool payWinnersEnabled;
        bool creatorPublicationApproved;
        bool opponentPublicationApproved;
        bool creatorPrivateResultApproved;
        bool opponentPrivateResultApproved;
        bool feesSettled;
        bool refundPublicPool;
        address privateResultProposer;
        uint64 firstBetId;
        uint64 lastBetId;
        uint64 createdConfigVersion;
        uint64 participantCount;
        uint64 betCount;
        uint128 totalPool;
        uint128 publicPool;
        uint128 privatePool;
        uint128 creatorDeposit;
        uint128 requiredPublicDeposit;
        uint128 creatorPublicationDeposit;
        uint128 opponentPublicationDeposit;
        uint128 totalPaid;
        uint128 platformRevenuePaid;
        uint128 creatorRevenuePaid;
        uint128 depositsReturned;
        uint128 depositsConfiscated;
        string title;
        string category;
        string sources;
        string conditions;
    }

    struct BetPosition {
        uint64 betId;
        uint64 eventId;
        address owner;
        uint8 outcome;
        uint8 poolKind; // 1 = private original, 2 = public pool
        bool claimed;
        bool listed;
        uint128 amount;
        uint128 askPrice;
        uint32 createdAt;
    }

    // Read-only history projection. Does not add or alter any storage field.
    struct HistoryPosition {
        uint64 betId;
        uint64 eventId;
        address owner;
        uint8 outcome;
        uint128 amount;
    }

    struct CreatorStats {
        uint32 eventsTotal;
        uint32 eventsResolved;
        uint32 eventsCancelled;
        uint32 eventsTimedOut;
        uint32 eventsDisputed;
        uint32 warnings;
        uint32 reputation;
        uint32 tempBanUntil;
        bool permanentBan;
    }

    struct Dispute {
        bool opened;
        bool resolved;
        address openedBy;
        uint32 openedAt;
        uint32 expiresAt;
        string comment;
    }

    struct Listing {
        uint64 betId;
        uint64 eventId;
        address seller;
        uint128 price;
        bool active;
        uint32 createdAt;
    }

    struct AutoSettlementState {
        uint64 nextBetIndex;
        uint64 paidPositions;
        uint128 totalAutoPaid;
        bool completed;
        uint32 updatedAt;
    }

    address public revenueAddress;
    uint64 public nextEventId;
    uint64 public nextBetId;
    uint64 public configVersion;
    uint64 public activeListingCount;

    mapping(uint64 => MarketEvent) public events;
    mapping(uint64 => EventConfigSnapshot) public eventConfigs;
    mapping(uint64 => mapping(uint8 => string)) public outcomeNames;
    mapping(uint64 => mapping(uint8 => uint128)) public privateOutcomePools;
    mapping(uint64 => mapping(uint8 => uint128)) public publicOutcomePools;
    mapping(uint64 => mapping(uint8 => uint64)) public publicOutcomeBetCount;
    mapping(uint64 => mapping(uint8 => uint64)) public privateOutcomeBetCount;

    mapping(uint64 => BetPosition) public betPositions;
    mapping(uint64 => uint64[]) public eventBetIds;
    mapping(uint64 => mapping(address => uint64[])) public eventUserBetIds;
    mapping(address => uint64[]) public userBetIds;
    mapping(address => uint64[]) public createdEventIds;
    mapping(address => uint64[]) public invitationIds;
    mapping(uint64 => mapping(address => uint64)) public ownedPositionCount;

    mapping(uint64 => Dispute) public disputes;
    mapping(uint64 => string) public adminDecisionComments;
    mapping(uint64 => Listing) public listings;
    mapping(uint64 => bool) public listingExists;
    mapping(uint64 => uint64) public activeListingByIndex;
    mapping(uint64 => uint64) public activeListingIndex;
    mapping(uint64 => AutoSettlementState) public autoSettlementStates;

    mapping(address => CreatorStats) public creatorStats;
    mapping(address => uint8) public activeEventCount;
    mapping(uint64 => mapping(address => bool)) public hasParticipated;
    mapping(address => uint32) public lastUserActionAt;

    mapping(address => string) public marketBanReasons;

    mapping(address => string) public walletNamesByAddress;
    mapping(uint256 => address) public walletNameOwner;

    // Identity/key registry для гибридного мессенджера (PM5.md, раздел 5.1).
    // Сами сообщения/файлы хранятся на сервере — здесь только публичный ключ
    // для шифрования и момент его последнего обновления (для ротации).
    mapping(address => uint256) public messengerPubKeys;
    mapping(address => uint32) public messengerKeyUpdatedAt;

    mapping(uint32 => uint256) public config;

    // Счётчик версии кода. Увеличивается при каждом успешном upgradeCode(),
    // чтобы можно было подтвердить, что обновление реально применилось.
    uint32 public codeVersion;

    // Шаг 3 мультитокена (MULTITOKEN_MAP.md): токен, в котором принимаются
    // все деньги события — залог, сбор, ставки, комиссии, выплаты.
    // Отсутствие записи трактуется как NACKL — см. _eventTokenOf.
    mapping(uint64 => uint32) public eventToken;

    // РЕЗЕРВ ПОД БУДУЩИЕ ДАННЫЕ. Объявлен с самого первого деплоя специально,
    // чтобы больше НИКОГДА не пришлось добавлять новую переменную состояния
    // в уже работающий контракт. Причина — авария 31.07.2026: добавление
    // переменной `eventToken` в живой контракт через обычный upgradeCode
    // (без onCodeUpgrade/tvm.resetStorage) необратимо сломало прежний PM5
    // `0:365d4db7...` — он перестал обрабатывать вообще любые сообщения,
    // включая откат. Подробности — PM5.md §24, скил /upgrade-code.
    //
    // Правило: любые новые данные будущих функций класть СЮДА, в ячейку по
    // своему ключу, а НЕ объявлять новую переменную состояния. Тогда набор
    // переменных не меняется и upgradeCode остаётся безопасным.
    mapping(uint32 => TvmCell) public extSlots;

    // Local values only: this struct does not add or change persistent fields.
    struct PaymentTrace {
        uint8 kind;
        uint8 refundMode;
        uint64 betId;
        address recipient;
        uint128 amount;
    }
    event MarketPaymentsV1(uint64 eventId, uint32 tokenId, PaymentTrace[] payments);

    event EventCreated(uint64 id, address creator, bool isPrivate, uint32 deadline);
    event InvitationAccepted(uint64 id, address opponent, uint128 stake);
    event InvitationRejected(uint64 id, address opponent);
    event PrivateBetPublished(uint64 id);
    event BetPlaced(uint64 betId, uint64 eventId, address owner, uint8 outcome, uint128 amount, uint8 poolKind);
    event ListingCreated(uint64 betId, uint64 eventId, address seller, uint128 price);
    event ListingCancelled(uint64 betId, uint64 eventId, address seller);
    event ListingBought(uint64 betId, uint64 eventId, address seller, address buyer, uint128 price);
    event ResultProposed(uint64 eventId, address actor, uint8 winner);
    event ResultAnnounced(uint64 eventId, uint8 winner, uint32 coolingEnd);
    event EventResolved(uint64 eventId, uint8 winner, bool payWinners);
    event EventCancelled(uint64 eventId, uint8 refundMode);
    event DisputeOpened(uint64 eventId, address openedBy);
    event AdminResolved(uint64 eventId, uint8 winner, bool refundAll, bool payWinners);
    event AdminDecisionRecorded(uint64 eventId, string comment);
    event PublicationDepositsResolved(uint64 eventId, uint8 fault, uint128 returnedAmount, uint128 confiscatedAmount);
    event WinningsClaimed(uint64 eventId, address claimant, uint128 amount);
    event WalletNameRegistered(address wallet, string walletName);
    // Создание кошелька сорвалось и вернулось (onBounce) — имя снято, всё как до активации.
    event WalletActivationRolledBack(address wallet, string walletName);
    event MessengerKeyUpdated(address user, uint256 pubKey, uint32 updatedAt);
    event ConfigChanged(uint32 key, uint256 oldValue, uint256 newValue, uint256 changedBy, uint32 ts);
    event RevenueAddressChanged(address oldValue, address newValue);
    event MarketBanChanged(address user, uint32 tempBanUntil, bool permanentBan, string reason);
    event ContractDeployed(address addr);
    event OperationRejected(address user, uint16 reason);
    event AutoSettlementProgress(
        uint64 eventId,
        uint64 nextBetIndex,
        uint64 totalBetCount,
        uint64 paidPositions,
        uint128 totalAutoPaid,
        bool completed
    );
    event BatchTransferExecuted(address actor, uint32 tokenId, uint128 amountEach, uint16 recipientCount);
    event CodeUpgraded(uint32 newVersion);

    modifier onlyOwner() {
        require(msg.pubkey() == tvm.pubkey(), 100);
        _;
    }

    modifier marketParticipation() {
        // Accept before guard evaluation, including low-value internal calls.
        tvm.accept();
        require(!_isUserBlocked(msg.sender), 101);
        _;
    }

    modifier userCooldown() {
        // A market ban restricts new participation, not existing obligations,
        // disputes, withdrawals or exits. Keep their role/status/time checks
        // and the shared five-second cooldown. New funded actions retain the
        // ban check in _consumeUserCooldown; editListing uses marketParticipation.
        // Accept here, before checks, to preserve low-value call gas behavior.
        tvm.accept();
        if (TX_COOLDOWN_SECONDS > 0 && lastUserActionAt.exists(msg.sender)) {
            require(uint32(block.timestamp) >= lastUserActionAt[msg.sender] + TX_COOLDOWN_SECONDS, 102);
        }
        lastUserActionAt[msg.sender] = uint32(block.timestamp);
        _;
    }

    function getTokens() private view {
        uint128 threshold = uint128(config[CFG_VMSHELL_REFILL_THRESHOLD]);
        if (address(this).balance >= threshold) {
            return;
        }
        gosh.mintshell(uint64(config[CFG_VMSHELL_REFILL_AMOUNT]));
    }

    constructor(address _revenueAddress, uint64 value) {
        gosh.cnvrtshellq(value);
        require(tvm.pubkey() != 0, 102);
        require(_revenueAddress != address(0), 103);
        tvm.accept();
        revenueAddress = _revenueAddress;
        nextEventId = 1;
        nextBetId = 1;
        configVersion = 1;
        codeVersion = 1;
        _initDefaults();
    }

    receive() external {}
    fallback() external {}

    // Значения ниже — согласованные владельцем 09.07.2026 (см. new_apk_plan_21.5.26.md
    // §27.10). ВАЖНО: PM5 уже задеплоен на mainnet — правка этой функции не меняет
    // уже работающий контракт (constructor выполняется один раз, при деплое), она
    // только фиксирует "правильные" значения для будущего редеплоя/аудита. Чтобы
    // применить эти же значения к уже живому контракту, нужны реальные вызовы
    // setConfig() через экран администратора.
    function _initDefaults() private {
        config[CFG_DEPOSIT_LOW] = 300_000_000;         // 0.3 NACKL
        config[CFG_DEPOSIT_MID] = 200_000_000;         // 0.2 NACKL
        config[CFG_DEPOSIT_HIGH] = 100_000_000;        // 0.1 NACKL
        config[CFG_EVENT_CREATION_FEE] = 100_000_000;  // 0.1 NACKL
        config[CFG_PLATFORM_PERCENT] = 2;
        config[CFG_MAX_CREATOR_PERCENT] = 3;
        config[CFG_PRIVATE_BET_CREATION_FEE] = 100_000_000; // 0.1 NACKL
        config[CFG_MIN_BET] = 100_000_000;             // 0.1 NACKL
        config[CFG_MAX_BET] = 0;                       // без лимита
        config[CFG_TIMEOUT_PERIOD] = 2 days;
        config[CFG_COOLING_PERIOD] = 5 minutes;
        config[CFG_DISPUTE_WINDOW] = 24 hours;
        config[CFG_RATING_DEFAULT] = 500;
        config[CFG_RATING_BONUS_HONEST] = 50;
        config[CFG_RATING_PENALTY_RESOLVE] = 0;
        config[CFG_RATING_PENALTY_REFUND] = 0;
        config[CFG_RATING_PENALTY_MILD] = 50;
        config[CFG_RATING_PENALTY_FRAUD] = 100;
        config[CFG_RATING_PENALTY_TIMEOUT] = 50;
        config[CFG_RATING_MIN_CREATE] = 100;
        config[CFG_RATING_THRESHOLD_BRONZE] = 400;
        config[CFG_RATING_THRESHOLD_SILVER] = 600;
        config[CFG_RATING_THRESHOLD_GOLD] = 800;
        config[CFG_CREATOR_FEE_BRONZE] = 1;
        config[CFG_CREATOR_FEE_SILVER] = 2;
        config[CFG_CREATOR_FEE_GOLD] = 3;
        config[CFG_MAX_ACTIVE_EVENTS] = 10;
        config[CFG_MIN_EVENT_DURATION] = 10 minutes;
        config[CFG_MAX_EVENT_DURATION] = 365 days;
        config[CFG_MAX_TITLE_LENGTH] = 300;
        config[CFG_MAX_CONDITIONS_LENGTH] = 400;
        config[CFG_SECONDARY_LISTING_FEE] = 100_000_000; // 0.1 NACKL
        config[CFG_SECONDARY_SALE_PERCENT] = 2;
        config[CFG_MAX_OUTCOME_LENGTH] = 200;
        config[CFG_MAX_CATEGORY_LENGTH] = 64;
        config[CFG_MAX_SOURCE_LENGTH] = 512;
        config[CFG_VMSHELL_REFILL_THRESHOLD] = 10_000_000_000; // 10 VMSHELL
        config[CFG_VMSHELL_REFILL_AMOUNT] = 20_000_000_000;    // 20 VMSHELL
        config[CFG_AUTO_SETTLEMENT_BATCH_SIZE] = 8;
        config[CFG_BATCH_TRANSFER_LIMIT] = 10;
        config[CFG_PN_INITIAL_BALANCE] = 50_000_000; // 0.05 VMSHELL
        config[CFG_APP_SCREENSHOTS_ENABLED] = 0;      // выключено по умолчанию — см. §27.10 (реально применяется в APK)
    }

    function prefundNote(address dest, uint128 shellAmount) external onlyOwner {
        // Platform fees are already sent to revenueAddress by the business
        // operation. This account also holds stakes, deposits and unpaid
        // settlements, so its balance is never an owner spending allowance.
        // Keep the deployed ABI, but reject the obsolete reserve-spending path.
        revert(4050);
    }

    // Disabled until the owner explicitly approves a dedicated registration key
    // and the exact PN3 code. Delegation is stored in the existing extension map.
    function configureWalletRegistrar(uint256 registrarPubkey, TvmCell walletCode,
        uint32 dailyLimit, uint128 initialBalance) external onlyOwner {
        require(registrarPubkey != tvm.pubkey(), 4060);
        require(initialBalance <= HARD_MAX_ACTIVATION_BALANCE, 4062);
        require(registrarPubkey == 0 || initialBalance > 0, 4063);
        tvm.accept();
        // The existing admin setting is the single source for future funding.
        // Zero dailyLimit means unlimited registrations, not a disabled role.
        if (registrarPubkey != 0 && config[CFG_PN_INITIAL_BALANCE] != initialBalance) {
            uint256 oldValue = config[CFG_PN_INITIAL_BALANCE];
            config[CFG_PN_INITIAL_BALANCE] = initialBalance;
            configVersion += 1;
            emit ConfigChanged(CFG_PN_INITIAL_BALANCE, oldValue, initialBalance,
                tvm.pubkey(), uint32(block.timestamp));
        }
        uint32 day = uint32(block.timestamp / 1 days);
        uint64 used = 0;
        if (extSlots.exists(EXT_SLOT_WALLET_REGISTRAR)) {
            (, , , , uint32 previousDay, uint64 previousUsed) = abi.decode(
                extSlots[EXT_SLOT_WALLET_REGISTRAR], (uint256, TvmCell, uint32, uint128, uint32, uint64));
            if (previousDay == day) used = previousUsed;
        }
        extSlots[EXT_SLOT_WALLET_REGISTRAR] = abi.encode(registrarPubkey, walletCode,
            dailyLimit, initialBalance, day, used);
        getTokens();
    }

    function getWalletRegistrar() external view returns(uint256 registrarPubkey,
        uint256 walletCodeHash, uint32 dailyLimit, uint128 initialBalance,
        uint32 quotaDay, uint64 usedToday) {
        if (!extSlots.exists(EXT_SLOT_WALLET_REGISTRAR)) return (0, 0, 0, 0, 0, 0);
        TvmCell walletCode;
        (registrarPubkey, walletCode, dailyLimit, initialBalance, quotaDay, usedToday) =
            abi.decode(extSlots[EXT_SLOT_WALLET_REGISTRAR], (uint256, TvmCell, uint32, uint128, uint32, uint64));
        walletCodeHash = tvm.hash(walletCode);
        initialBalance = uint128(config[CFG_PN_INITIAL_BALANCE]);
        uint32 day = uint32(block.timestamp / 1 days);
        if (quotaDay != day) { quotaDay = day; usedToday = 0; }
    }

    // Активация «всё или ничего» (20.11.2026): имя записывается вместе с отправкой
    // команды создания кошелька; если создание сорвётся, сеть вернёт сообщение и
    // onBounce снимет имя. Итог в сети всегда один из двух: «имя и кошелёк» или «ничего».
    // Имя уникально без учёта регистра (Kash и kash — одно имя), показывается как написано.
    function activateNamedWallet(uint256 ownerPubkey, string walletName) external {
        require(extSlots.exists(EXT_SLOT_WALLET_REGISTRAR), 4064);
        (uint256 registrarPubkey, TvmCell walletCode, uint32 dailyLimit,
            uint128 initialBalance, uint32 quotaDay, uint64 usedToday) = abi.decode(
            extSlots[EXT_SLOT_WALLET_REGISTRAR], (uint256, TvmCell, uint32, uint128, uint32, uint64));
        require(registrarPubkey != 0 && msg.pubkey() == registrarPubkey, 4065);
        // Bounds are established by configureWalletRegistrar; only that owner
        // method writes this slot. Keep pre-accept work inside gas credit.
        uint32 day = uint32(block.timestamp / 1 days);
        if (quotaDay != day) usedToday = 0;
        require(dailyLimit == 0 || usedToday < dailyLimit, 4066);
        // Reserve a bounded request before expensive validation/construction.
        // COMMIT retains the consumed quota and replay timestamp even when a
        // malformed delegated request subsequently fails. It emits no funding.
        tvm.setGasLimit(HARD_MAX_ACTIVATION_GAS);
        initialBalance = uint128(config[CFG_PN_INITIAL_BALANCE]);
        extSlots[EXT_SLOT_WALLET_REGISTRAR] = abi.encode(registrarPubkey, walletCode,
            dailyLimit, initialBalance, day, uint64(usedToday + 1));
        tvm.commit();
        require(ownerPubkey != 0 && _isValidName(walletName), 112);
        // Адрес кошелька считается от имени КАК НАПИСАНО (формула кода кошелька не меняется),
        // а занятость имени — по ключу без учёта регистра.
        uint256 nameHash = sha256(walletName);
        uint256 nameKey = _nameKey(walletName);
        TvmCell stateInit = abi.encodeStateInit({contr: PrivateNoteV3, code: walletCode,
            pubkey: ownerPubkey, varInit: {_ownerPubkey: ownerPubkey, _walletNameHash: nameHash}});
        address addr = address.makeAddrStd(0, tvm.hash(stateInit));
        if (walletNameOwner.exists(nameKey)) {
            // Повтор той же активации ничего не делает; чужое имя (в любом регистре) — отказ.
            require(walletNameOwner[nameKey] == addr && walletNamesByAddress[addr] == walletName, 114);
            return;
        }
        require(bytes(walletNamesByAddress[addr]).length == 0, 115);
        // Do not schedule an action unless existing native funds cover both
        // the gas cap and all forwarding fees. An action-phase rollback would
        // otherwise also undo the quota checkpoint. No mint/convert action is
        // delegated to the registrar.
        require(uint128(address(this).balance) > initialBalance + _activationResourceReserve(stateInit), 4069);
        walletNameOwner[nameKey] = addr;
        walletNamesByAddress[addr] = walletName;
        // No arbitrary payload, destination, value or extra currencies; never
        // convert SHELL or spend a participant token to fund registration.
        new PrivateNoteV3{stateInit: stateInit, value: varuint16(initialBalance), flag: 1,
            bounce: true}(address(this), 0, walletName);
        emit WalletNameRegistered(addr, walletName);
        emit ContractDeployed(addr);
    }

    // Gas prices (WC config 21) and forwarding prices (WC config 25) are read
    // live. Include an upper bound for one deployment and two small signals;
    // unknown config formats/code sizes fail before any outbound action.
    function _activationResourceReserve(TvmCell stateInit) private pure returns (uint128) {
        optional(TvmCell) gasConfig = tvm.rawConfigParam(21);
        optional(TvmCell) fwdConfig = tvm.rawConfigParam(25);
        require(gasConfig.hasValue() && fwdConfig.hasValue(), 4068);
        TvmSlice gas = gasConfig.get().toSlice();
        uint8 tag = gas.load(uint8);
        uint64 flatLimit = 0;
        uint64 flatPrice = 0;
        if (tag == 0xd1) {
            flatLimit = gas.load(uint64);
            flatPrice = gas.load(uint64);
            tag = gas.load(uint8);
        }
        require(tag == 0xdd || tag == 0xde, 4068);
        uint64 gasPrice = gas.load(uint64);
        uint128 gasCost = uint128(flatPrice);
        if (HARD_MAX_ACTIVATION_GAS > flatLimit) {
            gasCost += (uint128(HARD_MAX_ACTIVATION_GAS - flatLimit) * uint128(gasPrice) + 0xffff) >> 16;
        }
        TvmSlice fwd = fwdConfig.get().toSlice();
        require(fwd.load(uint8) == 0xea, 4068);
        uint64 lumpPrice = fwd.load(uint64);
        uint64 bitPrice = fwd.load(uint64);
        uint64 cellPrice = fwd.load(uint64);
        (uint cells, uint bits, ) = stateInit.dataSize(1024);
        uint128 fwdCost = 3 * uint128(lumpPrice) + ((
            uint128(cells + 64) * uint128(cellPrice) +
            uint128(bits + 65536) * uint128(bitPrice) + 0xffff) >> 16);
        return gasCost + fwdCost;
    }

    function deployNewContract(
        TvmCell stateInit,
        uint128 initialBalance,
        TvmCell payload
    ) external onlyOwner {
        tvm.accept();
        address addr = address.makeAddrStd(0, tvm.hash(stateInit));
        addr.transfer({
            value: varuint16(initialBalance),
            bounce: false,
            flag: 0,
            body: payload,
            stateInit: stateInit
        });
        emit ContractDeployed(addr);
    
        getTokens();

    }

    // Создание именованного кошелька — только через activateNamedWallet (20.11.2026).
    // Эти пути обходили правило «всё или ничего» (bounce: false, произвольный stateInit),
    // поэтому отключены; подписи оставлены, чтобы не менять описание контракта (ABI).
    function deployNamedWallet(
        TvmCell stateInit,
        uint128 initialBalance,
        TvmCell payload,
        string walletName
    ) external onlyOwner {
        revert(4067);
    }

    function deployNamedWalletWithDefaultBalance(
        TvmCell stateInit,
        TvmCell payload,
        string walletName
    ) external onlyOwner {
        revert(4067);
    }

    // Ручной повтор активации больше не нужен: частичного состояния «имя есть, кошелька нет»
    // не бывает. Подпись оставлена ради прежнего ABI.
    function retryNamedWalletActivation(uint256 ownerPubkey, string walletName) external {
        revert(4067);
    }

    function exchangeToken(uint64 value) external onlyOwner {
        // Platform fees are already sent to revenueAddress by the business
        // operation. This account also holds stakes, deposits and unpaid
        // settlements, so its balance is never an owner spending allowance.
        // Keep the deployed ABI, but reject the obsolete reserve-spending path.
        revert(4050);
    }

    // Shellnet-only bootstrap: create this contract's own DappConfig through
    // the official DappRoot. The destination and method are fixed; no arbitrary
    // outbound message or user funds can be routed through this entry point.
    function createDappConfig(uint128 shellAmount) external onlyOwner {
        require(shellAmount >= 100_000_000_000, 4090);
        mapping(uint32 => varuint32) cc;
        cc[SHELL_ID] = shellAmount;
        tvm.accept();
        IDappRootShellnet(ROOT_DAPP_ROOT).deployNewConfigCustom{
            value: 10_000_000,
            currencies: cc,
            flag: 1
        }(null);
    }

    function sendMessage(
        address dest,
        uint128 value,
        mapping(uint32 => varuint32) cc,
        bool bounce,
        uint8 flags,
        TvmCell payload
    ) external onlyOwner {
        // Platform fees are already sent to revenueAddress by the business
        // operation. This account also holds stakes, deposits and unpaid
        // settlements, so its balance is never an owner spending allowance.
        // Keep the deployed ABI, but reject the obsolete reserve-spending path.
        revert(4050);
    }

    function sendBatch(
        address[] recipients,
        uint32 tokenId,
        uint128 amountEach
    ) external onlyOwner {
        // Platform fees are already sent to revenueAddress by the business
        // operation. This account also holds stakes, deposits and unpaid
        // settlements, so its balance is never an owner spending allowance.
        // Keep the deployed ABI, but reject the obsolete reserve-spending path.
        revert(4050);
    }

    // Multisig sends one message with all tokens and this payload; PM3 fans it out.
    function distributeIncomingBatch(
        address[] recipients,
        uint32 tokenId,
        uint128 amountEach
    ) external {
        require(msg.sender == revenueAddress, 4031);
        _validateBatchTransfer(recipients, tokenId, amountEach);
        uint16 count = uint16(recipients.length);
        uint128 totalAmount = uint128(uint256(amountEach) * uint256(count));
        require(_incomingCurrency(tokenId) == totalAmount, 4032);
        require(!_hasUnexpectedBatchCurrencies(tokenId), 4041);
        tvm.accept();
        for (uint16 i = 0; i < count; i++) {
            _sendCurrency(recipients[i], tokenId, amountEach);
        }
        emit BatchTransferExecuted(msg.sender, tokenId, amountEach, count);
            getTokens();
    }

    function _validateBatchTransfer(
        address[] recipients,
        uint32 tokenId,
        uint128 amountEach
    ) private view {
        require(tokenId == NACKL_ID || tokenId == SHELL_ID || tokenId == USDC_ID, 4033);
        require(amountEach > 0, 4034);
        require(recipients.length > 0, 4035);
        require(recipients.length <= config[CFG_BATCH_TRANSFER_LIMIT], 4036);
        require(recipients.length <= HARD_MAX_BATCH_ACTIONS, 4037);
        require(uint256(amountEach) * uint256(recipients.length) <= (uint256(1) << 128) - 1, 4038);
        for (uint16 i = 0; i < recipients.length; i++) {
            require(recipients[i] != address(0) && recipients[i] != address(this), 4039);
        }
    }

    function _hasUnexpectedBatchCurrencies(uint32 selectedTokenId) private view returns (bool) {
        if (selectedTokenId != NACKL_ID && _incomingCurrency(NACKL_ID) > 0) return true;
        if (selectedTokenId != SHELL_ID && _incomingCurrency(SHELL_ID) > 0) return true;
        if (selectedTokenId != USDC_ID && _incomingCurrency(USDC_ID) > 0) return true;
        return false;
    }

    function setRevenueAddress(address newRevenueAddress) external onlyOwner {
        tvm.accept();
        require(newRevenueAddress != address(0), 116);
        address oldValue = revenueAddress;
        revenueAddress = newRevenueAddress;
        emit RevenueAddressChanged(oldValue, newRevenueAddress);
    
        getTokens();

    }

    function setMarketBan(
        address user,
        uint32 tempBanDays,
        bool permanentBan,
        string reason
    ) external onlyOwner {
        tvm.accept();
        require(user != address(0), 4015);
        require(tempBanDays <= 3650, 4016);
        require(tempBanDays > 0 || permanentBan, 4017);
        require(_utf8Length(reason) > 0 && _utf8Length(reason) <= HARD_MAX_ADMIN_COMMENT_LENGTH, 4018);
        if (!creatorStats.exists(user)) {
            creatorStats[user].reputation = uint32(config[CFG_RATING_DEFAULT]);
        }
        creatorStats[user].tempBanUntil = tempBanDays > 0
            ? uint32(block.timestamp) + tempBanDays * 1 days
            : 0;
        creatorStats[user].permanentBan = permanentBan;
        marketBanReasons[user] = reason;
        emit MarketBanChanged(
            user,
            creatorStats[user].tempBanUntil,
            permanentBan,
            reason
        );
    
        getTokens();

    }

    function clearMarketBan(address user) external onlyOwner {
        tvm.accept();
        require(user != address(0), 4019);
        creatorStats[user].tempBanUntil = 0;
        creatorStats[user].permanentBan = false;
        delete marketBanReasons[user];
        emit MarketBanChanged(user, 0, false, "");
    
        getTokens();

    }

    function setConfig(uint32 key, uint256 value) external onlyOwner {
        tvm.accept();
        require(_isValidConfigKey(key), 103);
        _validateConfigValue(key, value);
        if (key == CFG_PLATFORM_PERCENT) {
            require(value + config[CFG_MAX_CREATOR_PERCENT] <= 100, 110);
        }
        if (key == CFG_MAX_CREATOR_PERCENT) {
            require(value + config[CFG_PLATFORM_PERCENT] <= 100, 111);
        }
        uint256 oldValue = config.exists(key) ? config[key] : 0;
        config[key] = value;
        configVersion += 1;
        emit ConfigChanged(key, oldValue, value, tvm.pubkey(), uint32(block.timestamp));
    
        getTokens();

    }

    function getConfig(uint32 key) external view returns (uint256) {
        return config.exists(key) ? config[key] : 0;
    }

    // Обновление кода контракта на месте (адрес, баланс и все данные
    // сохраняются).
    //
    // ⚠️ ПРИМЕНИМО ТОЛЬКО К ПРАВКАМ ЛОГИКИ. Разрешено: менять тело функций,
    // добавлять НОВЫЕ функции, менять константы. ЗАПРЕЩЕНО: добавлять,
    // удалять или менять тип переменных состояния — включая «безобидное»
    // дописывание новой переменной в самый конец списка.
    //
    // Прежняя версия этого комментария утверждала обратное («новые переменные
    // можно дописывать в конец») — это неверно и 31.07.2026 необратимо
    // сломало предыдущий PM5 `0:365d4db7...`: он перестал обрабатывать любые
    // сообщения, включая попытку отката. Причина подтверждена официальной
    // документацией компилятора (gosh-sh/TVM-Solidity-Compiler, API.md,
    // раздел onCodeUpgrade): при изменении НАБОРА переменных состояния
    // обязателен механизм onCodeUpgrade + tvm.resetStorage(), встроенный в
    // старый код ЗАРАНЕЕ. Разбор — PM5.md §24, процедура — скил /upgrade-code.
    //
    // Новые данные складывать в `extSlots` (см. объявление) — тогда набор
    // переменных не меняется и эта функция остаётся безопасной.
    function upgradeCode(TvmCell newcode) external onlyOwner {
        tvm.accept();
        // Долить газ ДО начала работы: если баланс на нуле, сам апгрейд
        // выполниться не сможет.
        getTokens();
        tvm.setcode(newcode);
        tvm.setCurrentCode(newcode);
        codeVersion += 1;
        emit CodeUpgraded(codeVersion);
    }


    // ── БЕЗОПАСНОЕ ОБНОВЛЕНИЕ С ПЕРЕНОСОМ ДАННЫХ ────────────────────────────
    //
    // Отдельная функция, а НЕ правка upgradeCode выше — намеренно. Рядовые
    // обновления (только логика) продолжают идти прежним, трижды проверенным
    // путём; этот путь лежит выключенным и включается сознательно, лишь когда
    // апгрейд действительно меняет НАБОР переменных состояния. В обменнике и
    // кошельке сделано иначе (там мигрирует любой апгрейд) — для PM5 это
    // слишком рискованно: здесь лежат деньги всего маркета, и ошибка в списке
    // упаковки убивала бы контракт на первом же рядовом обновлении.
    //
    // Когда применять — см. скил /upgrade-code, раздел 1 (категории A и B).
    // Перед вызовом ОБЯЗАТЕЛЬНО прогнать статическую сверку списка переменных
    // с секцией fields в ABI (скрипт из того же скила, раздел 2, правило 4).
    //
    // Механизм проверен живой транзакцией 13.08.2026 на отдельном тестовом
    // кошельке UpgradeTest1 (0:76c80c2b...): данные уцелели полностью, новая
    // переменная добавилась, ключ владельца после resetStorage сохранился.
    function upgradeCodeWithMigration(TvmCell newcode) external onlyOwner {
        tvm.accept();
        // Долить газ ДО начала работы: onCodeUpgrade завершает выполнение, и
        // до конца этой функции дело не дойдёт.
        getTokens();
        // ФОРМАТ ЯЧЕЙКИ — контракт между версиями, менять только осознанно.
        // Список сгенерирован из секции fields в PredictionMarketV5.abi.json и
        // сверен с объявлениями контракта: tvm.pubkey() + все 39 переменных
        // состояния. Служебные _timestamp/_constructorFlag не пакуются —
        // tvm.resetStorage() их не затрагивает.
        //
        // tvm.pubkey() здесь критичен: владелец PM5 проверяется как
        // msg.pubkey() == tvm.pubkey(). Без восстановления ключа контракт
        // перестал бы принимать любые владельческие вызовы.
        TvmCell state = abi.encode(
            tvm.pubkey(),
            revenueAddress,
            nextEventId,
            nextBetId,
            configVersion,
            activeListingCount,
            events,
            eventConfigs,
            outcomeNames,
            privateOutcomePools,
            publicOutcomePools,
            publicOutcomeBetCount,
            privateOutcomeBetCount,
            betPositions,
            eventBetIds,
            eventUserBetIds,
            userBetIds,
            createdEventIds,
            invitationIds,
            ownedPositionCount,
            disputes,
            adminDecisionComments,
            listings,
            listingExists,
            activeListingByIndex,
            activeListingIndex,
            autoSettlementStates,
            creatorStats,
            activeEventCount,
            hasParticipated,
            lastUserActionAt,
            marketBanReasons,
            walletNamesByAddress,
            walletNameOwner,
            messengerPubKeys,
            messengerKeyUpdatedAt,
            config,
            codeVersion,
            eventToken,
            extSlots
        );
        tvm.setcode(newcode);
        tvm.setCurrentCode(newcode);
        // Выполнится уже НОВЫМ кодом. Ничего после этой строки не исполнится:
        // onCodeUpgrade неявно вызывает tvm.commit() и завершает выполнение
        // с кодом 0 — поэтому codeVersion увеличивается внутри неё.
        onCodeUpgrade(state);
    }

    // Приёмник состояния при обновлении кода.
    //
    // functionID(2) зафиксирован намеренно (рекомендация API.md): старый код
    // вызывает эту функцию по числовому идентификатору, и он не должен
    // меняться между версиями — иначе старый код её просто не найдёт.
    //
    // Ровно один аргумент TvmCell — тоже намеренно: состав данных внутри
    // ячейки можно менять от версии к версии, а сигнатура остаётся вечной.
    //
    // Выполняется при upgradeCodeWithMigration из прежней версии: распаковка должна
    // в точности соответствовать упаковке старого кода (сверка — скил
    // /check-upgrade-migration). Переход 10 → 11 дополнительно пересобирает
    // реестр имён (ключ без учёта регистра) — см. ниже.
    function onCodeUpgrade(TvmCell state) private functionID(2) {
        // Сбрасываем хранилище безусловно: шаг работает одинаково и когда
        // раскладка изменилась, и когда осталась прежней. Все значения ниже
        // восстанавливаются явно, поэтому сброс ничего не теряет.
        tvm.resetStorage();
        (
            uint256 old_pubkey,
            address old_revenueAddress,
            uint64 old_nextEventId,
            uint64 old_nextBetId,
            uint64 old_configVersion,
            uint64 old_activeListingCount,
            mapping(uint64 => MarketEvent) old_events,
            mapping(uint64 => EventConfigSnapshot) old_eventConfigs,
            mapping(uint64 => mapping(uint8 => string)) old_outcomeNames,
            mapping(uint64 => mapping(uint8 => uint128)) old_privateOutcomePools,
            mapping(uint64 => mapping(uint8 => uint128)) old_publicOutcomePools,
            mapping(uint64 => mapping(uint8 => uint64)) old_publicOutcomeBetCount,
            mapping(uint64 => mapping(uint8 => uint64)) old_privateOutcomeBetCount,
            mapping(uint64 => BetPosition) old_betPositions,
            mapping(uint64 => uint64[]) old_eventBetIds,
            mapping(uint64 => mapping(address => uint64[])) old_eventUserBetIds,
            mapping(address => uint64[]) old_userBetIds,
            mapping(address => uint64[]) old_createdEventIds,
            mapping(address => uint64[]) old_invitationIds,
            mapping(uint64 => mapping(address => uint64)) old_ownedPositionCount,
            mapping(uint64 => Dispute) old_disputes,
            mapping(uint64 => string) old_adminDecisionComments,
            mapping(uint64 => Listing) old_listings,
            mapping(uint64 => bool) old_listingExists,
            mapping(uint64 => uint64) old_activeListingByIndex,
            mapping(uint64 => uint64) old_activeListingIndex,
            mapping(uint64 => AutoSettlementState) old_autoSettlementStates,
            mapping(address => CreatorStats) old_creatorStats,
            mapping(address => uint8) old_activeEventCount,
            mapping(uint64 => mapping(address => bool)) old_hasParticipated,
            mapping(address => uint32) old_lastUserActionAt,
            mapping(address => string) old_marketBanReasons,
            mapping(address => string) old_walletNamesByAddress,
            mapping(uint256 => address) old_walletNameOwner,
            mapping(address => uint256) old_messengerPubKeys,
            mapping(address => uint32) old_messengerKeyUpdatedAt,
            mapping(uint32 => uint256) old_config,
            uint32 old_codeVersion,
            mapping(uint64 => uint32) old_eventToken,
            mapping(uint32 => TvmCell) old_extSlots
        ) = abi.decode(state, (
            uint256,
            address,
            uint64,
            uint64,
            uint64,
            uint64,
            mapping(uint64 => MarketEvent),
            mapping(uint64 => EventConfigSnapshot),
            mapping(uint64 => mapping(uint8 => string)),
            mapping(uint64 => mapping(uint8 => uint128)),
            mapping(uint64 => mapping(uint8 => uint128)),
            mapping(uint64 => mapping(uint8 => uint64)),
            mapping(uint64 => mapping(uint8 => uint64)),
            mapping(uint64 => BetPosition),
            mapping(uint64 => uint64[]),
            mapping(uint64 => mapping(address => uint64[])),
            mapping(address => uint64[]),
            mapping(address => uint64[]),
            mapping(address => uint64[]),
            mapping(uint64 => mapping(address => uint64)),
            mapping(uint64 => Dispute),
            mapping(uint64 => string),
            mapping(uint64 => Listing),
            mapping(uint64 => bool),
            mapping(uint64 => uint64),
            mapping(uint64 => uint64),
            mapping(uint64 => AutoSettlementState),
            mapping(address => CreatorStats),
            mapping(address => uint8),
            mapping(uint64 => mapping(address => bool)),
            mapping(address => uint32),
            mapping(address => string),
            mapping(address => string),
            mapping(uint256 => address),
            mapping(address => uint256),
            mapping(address => uint32),
            mapping(uint32 => uint256),
            uint32,
            mapping(uint64 => uint32),
            mapping(uint32 => TvmCell)
        ));
        // Ключ контракта — первым: без него внешние сообщения перестанут
        // проходить проверку подписи и контракт станет неуправляемым.
        tvm.setPubkey(old_pubkey);
        revenueAddress = old_revenueAddress;
        nextEventId = old_nextEventId;
        nextBetId = old_nextBetId;
        configVersion = old_configVersion;
        activeListingCount = old_activeListingCount;
        events = old_events;
        eventConfigs = old_eventConfigs;
        outcomeNames = old_outcomeNames;
        privateOutcomePools = old_privateOutcomePools;
        publicOutcomePools = old_publicOutcomePools;
        publicOutcomeBetCount = old_publicOutcomeBetCount;
        privateOutcomeBetCount = old_privateOutcomeBetCount;
        betPositions = old_betPositions;
        eventBetIds = old_eventBetIds;
        eventUserBetIds = old_eventUserBetIds;
        userBetIds = old_userBetIds;
        createdEventIds = old_createdEventIds;
        invitationIds = old_invitationIds;
        ownedPositionCount = old_ownedPositionCount;
        disputes = old_disputes;
        adminDecisionComments = old_adminDecisionComments;
        listings = old_listings;
        listingExists = old_listingExists;
        activeListingByIndex = old_activeListingByIndex;
        activeListingIndex = old_activeListingIndex;
        autoSettlementStates = old_autoSettlementStates;
        creatorStats = old_creatorStats;
        activeEventCount = old_activeEventCount;
        hasParticipated = old_hasParticipated;
        lastUserActionAt = old_lastUserActionAt;
        marketBanReasons = old_marketBanReasons;
        walletNamesByAddress = old_walletNamesByAddress;
        // Версия 11 (20.11.2026): реестр «имя → адрес» переходит на ключ без учёта
        // регистра. Источник правды — «адрес → имя»; прежний old_walletNameOwner
        // (ключ — sha256 имени как написано) не переносится, а строится заново.
        // Совпадение имён без учёта регистра прерывает обновление целиком
        // (ничего не меняется) — проверено заранее: среди 21 имени двойников нет.
        delete old_walletNameOwner;
        for ((address nameWallet, string walletName) : old_walletNamesByAddress) {
            uint256 nameKey = _nameKey(walletName);
            require(!walletNameOwner.exists(nameKey), 116);
            walletNameOwner[nameKey] = nameWallet;
        }
        messengerPubKeys = old_messengerPubKeys;
        messengerKeyUpdatedAt = old_messengerKeyUpdatedAt;
        config = old_config;
        eventToken = old_eventToken;
        extSlots = old_extSlots;
        codeVersion = old_codeVersion + 1;
        emit CodeUpgraded(codeVersion);
    }

    function getCodeVersion() external view returns (uint32) {
        return codeVersion;
    }

    function getVersion() external pure returns (uint32) {
        return 5;
    }

    function getVersionName() external pure returns (string) {
        return "PM5";
    }

    // Read capability from the actual code, never infer it from codeVersion.
    // Version 1 preserves exits/obligations while banning new participation.
    function getMarketBanPolicyVersion() external pure returns (uint8 policyVersion) {
        return 1;
    }

    function getConfigs(uint32[] keys) external view returns (uint256[]) {
        uint256[] values = new uint256[](keys.length);
        for (uint32 i = 0; i < keys.length; i++) {
            uint32 key = keys[i];
            values[i] = config.exists(key) ? config[key] : 0;
        }
        return values;
    }

    function estimateForwardFee(TvmCell payload) external pure returns (uint128) {
        return _estimateFwdFee(payload);
    }

    function estimateOwnerMessageValue(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_PM_SEND) + _estimateFwdFee(payload);
    }

    function estimateDeploymentValue(TvmCell stateInit, TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_PM_DEPLOY) + _estimateStateInitFwdFee(stateInit) + _estimateFwdFee(payload);
    }

    function estimateDeploymentCost(
        uint64 gasUnits,
        TvmCell stateInit,
        TvmCell payload
    ) external pure returns (uint128 gasCost) {
        gasCost = _gasToNative(gasUnits) + _estimateStateInitFwdFee(stateInit) + _estimateFwdFee(payload);
    }

    // Точный расчёт суммы для value перед вызовом createEvent через
    // PN.execute — вместо того чтобы гадать (0.1 или 1 VMSHELL), клиент
    // сначала вызывает этот геттер и отправляет ровно то, что он вернул
    // (+ небольшой запас, например 10-15%, на случай нестандартно
    // длинного текста события).
    function estimateCreateEventGas(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_CREATE_EVENT) + _estimateFwdFee(payload);
    }

    // Универсальный расчёт для функций, для которых ещё нет своего
    // именованного геттера (gasUnits подбирается по факту тестирования
    // конкретной функции, как это было сделано для createEvent).
    function estimateActionCost(uint64 gasUnits, TvmCell payload) external pure returns (uint128) {
        return _gasToNative(gasUnits) + _estimateFwdFee(payload);
    }

    // Определяет, сработает ли внутри _syncEvent() цикл авто-расчёта выплат
    // ПРЯМО СЕЙЧАС для данного события (та же логика, что в _syncEvent).
    function _wouldAutoSettle(uint64 eventId) private view returns (bool) {
        if (!events.exists(eventId)) {
            return false;
        }
        MarketEvent e = events[eventId];
        uint32 nowTs = uint32(block.timestamp);
        if (e.status == STATUS_WAIT_OPPONENT && nowTs > _bettingDeadlineOf(eventId)) {
            return true;
        }
        if (e.status == STATUS_OPEN && nowTs > e.resolveBy) {
            return true;
        }
        if (e.status == STATUS_DISPUTED && e.disputeExpiresAt > 0 && nowTs > e.disputeExpiresAt) {
            return true;
        }
        if (e.status == STATUS_COOLING && e.coolingEnd > 0 && nowTs >= e.coolingEnd) {
            return true;
        }
        return false;
    }

    // Сколько дополнительных единиц газа добавит цикл авто-расчёта, если он
    // сработает для этого события прямо сейчас (0, если не сработает).
    function _autoSettlementGasUnits(uint64 eventId) private view returns (uint64) {
        if (!_wouldAutoSettle(eventId)) {
            return 0;
        }
        uint64 total = uint64(eventBetIds[eventId].length);
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = total > batchSize ? batchSize : total;
        return EST_GAS_AUTOSETTLE_BASE + capped * EST_GAS_AUTOSETTLE_PER_POSITION;
    }

    // Именованные геттеры точного расчёта газа для остальных платных
    // функций. Каждый учитывает возможное срабатывание авто-расчёта прямо
    // по состоянию конкретного события — если сейчас не сработает, addon
    // будет 0, и геттер вернёт just базовую стоимость.
    function estimateAcceptInvitationGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_ACCEPT_INVITATION + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateRejectInvitationGas(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_REJECT_INVITATION) + _estimateFwdFee(payload);
    }

    function estimateRequestPublicationGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_REQUEST_PUBLICATION + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimatePlaceBetGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_PLACE_BET + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateResolveEventGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_RESOLVE_EVENT + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateProposePrivateResultGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_PROPOSE_PRIVATE_RESULT + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateConfirmPrivateResultGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        // confirmPrivateResult вызывает _runAutoSettlement напрямую (не
        // только через _syncEvent), поэтому addon учитывается всегда,
        // когда событие ещё открыто (не только по _wouldAutoSettle).
        uint64 total = uint64(eventBetIds[eventId].length);
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = total > batchSize ? batchSize : total;
        uint64 addon = EST_GAS_AUTOSETTLE_BASE + capped * EST_GAS_AUTOSETTLE_PER_POSITION;
        return _gasToNative(EST_GAS_CONFIRM_PRIVATE_RESULT + addon) + _estimateFwdFee(payload);
    }

    function estimateDisputePrivateResultGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_DISPUTE_PRIVATE_RESULT + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateFinalizeEventGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_FINALIZE_EVENT + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateOpenDisputeGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_OPEN_DISPUTE + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateTriggerTimeoutGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        // triggerTimeout сам всегда завершается вызовом авто-расчёта (не
        // через таймингову проверку _wouldAutoSettle, а безусловно).
        uint64 total = uint64(eventBetIds[eventId].length);
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = total > batchSize ? batchSize : total;
        uint64 addon = EST_GAS_AUTOSETTLE_BASE + capped * EST_GAS_AUTOSETTLE_PER_POSITION;
        return _gasToNative(EST_GAS_TRIGGER_TIMEOUT + addon) + _estimateFwdFee(payload);
    }

    function estimateCancelEventGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        // cancelEvent тоже безусловно вызывает авто-расчёт в конце.
        uint64 total = uint64(eventBetIds[eventId].length);
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = total > batchSize ? batchSize : total;
        uint64 addon = EST_GAS_AUTOSETTLE_BASE + capped * EST_GAS_AUTOSETTLE_PER_POSITION;
        return _gasToNative(EST_GAS_CANCEL_EVENT + addon) + _estimateFwdFee(payload);
    }

    function estimateClaimPositionGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_CLAIM_POSITION_BASE + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateListBetForSaleGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_LIST_BET_FOR_SALE + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateEditListingGas(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_EDIT_LISTING) + _estimateFwdFee(payload);
    }

    function estimateCancelListingGas(TvmCell payload) external pure returns (uint128) {
        return _gasToNative(EST_GAS_CANCEL_LISTING) + _estimateFwdFee(payload);
    }

    function estimateCleanupListingGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_CLEANUP_LISTING + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateBuyBetGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_BUY_BET + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    function estimateSyncEventGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        return _gasToNative(EST_GAS_SYNC_EVENT_BASE + _autoSettlementGasUnits(eventId)) + _estimateFwdFee(payload);
    }

    // claimWinnings и continueAutoSettlement не проходят через _syncEvent —
    // у них свой прямой цикл, количество итераций известно заранее через
    // уже существующие геттеры (getUserEventBetCount / getEventBetCount).
    function estimateClaimWinningsGas(uint64 eventId, address claimant, TvmCell payload) external view returns (uint128) {
        uint64 count = uint64(eventUserBetIds[eventId][claimant].length);
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = count > batchSize ? batchSize : count;
        return _gasToNative(EST_GAS_CLAIM_WINNINGS_BASE + capped * EST_GAS_CLAIM_PER_POSITION) + _estimateFwdFee(payload);
    }

    function estimateContinueAutoSettlementGas(uint64 eventId, TvmCell payload) external view returns (uint128) {
        AutoSettlementState s = autoSettlementStates[eventId];
        uint64 total = uint64(eventBetIds[eventId].length);
        uint64 remaining = total > s.nextBetIndex ? total - s.nextBetIndex : 0;
        uint64 batchSize = uint64(_autoSettlementBatchSize());
        uint64 capped = remaining > batchSize ? batchSize : remaining;
        return _gasToNative(EST_GAS_CONTINUE_SETTLEMENT_BASE + capped * EST_GAS_AUTOSETTLE_PER_POSITION) + _estimateFwdFee(payload);
    }

    function _validateConfigValue(uint32 key, uint256 value) private view {
        if (key == CFG_PLATFORM_PERCENT || key == CFG_MAX_CREATOR_PERCENT || key == CFG_SECONDARY_SALE_PERCENT ||
            key == CFG_CREATOR_FEE_BRONZE || key == CFG_CREATOR_FEE_SILVER || key == CFG_CREATOR_FEE_GOLD ||
            key == CFG_CREATOR_FEE_DIAMOND) {
            require(value <= 100, 104);
        }
        if (key == CFG_MAX_ACTIVE_EVENTS) {
            require(value > 0 && value <= 255, 117);
        }
        if (key == CFG_MIN_BET && config[CFG_MAX_BET] > 0) {
            require(value <= config[CFG_MAX_BET], 118);
        }
        if (key == CFG_MAX_BET && value > 0) {
            require(value >= config[CFG_MIN_BET], 119);
        }
        if (key == CFG_MIN_EVENT_DURATION) {
            require(value <= config[CFG_MAX_EVENT_DURATION] && value <= 0xFFFFFFFF, 120);
        }
        if (key == CFG_MAX_EVENT_DURATION) {
            require(value >= config[CFG_MIN_EVENT_DURATION] && value <= 0xFFFFFFFF, 121);
        }
        if (key >= CFG_TIMEOUT_PERIOD && key <= CFG_DISPUTE_WINDOW) {
            require(value > 0 && value <= 0xFFFFFFFF, 122);
        }
        if (key >= CFG_RATING_DEFAULT && key <= CFG_RATING_THRESHOLD_GOLD) {
            require(value <= 0xFFFFFFFF, 123);
        }
        if (key == CFG_RATING_THRESHOLD_BRONZE) {
            require(value < config[CFG_RATING_THRESHOLD_SILVER], 126);
        }
        // Порог «Бронза» в расчётах не участвует (Бронза — всё ниже Серебра), поэтому
        // Серебро с ним больше не сверяется (10.11.2026).
        if (key == CFG_RATING_THRESHOLD_SILVER) {
            require(value > 0 && value < config[CFG_RATING_THRESHOLD_GOLD], 127);
        }
        if (key == CFG_RATING_THRESHOLD_GOLD) {
            require(value > config[CFG_RATING_THRESHOLD_SILVER] &&
                (!config.exists(CFG_RATING_THRESHOLD_DIAMOND) || value < config[CFG_RATING_THRESHOLD_DIAMOND]), 128);
        }
        if (key == CFG_RATING_THRESHOLD_DIAMOND) {
            require(value > config[CFG_RATING_THRESHOLD_GOLD] && value <= 1000, 148);
        }
        if (key == CFG_CREATOR_FEE_BRONZE) {
            require(value <= config[CFG_CREATOR_FEE_SILVER], 145);
        }
        if (key == CFG_CREATOR_FEE_SILVER) {
            require(value >= config[CFG_CREATOR_FEE_BRONZE] && value <= config[CFG_CREATOR_FEE_GOLD], 146);
        }
        if (key == CFG_CREATOR_FEE_GOLD) {
            require(value >= config[CFG_CREATOR_FEE_SILVER] && value <= config[CFG_MAX_CREATOR_PERCENT] &&
                (!config.exists(CFG_CREATOR_FEE_DIAMOND) || value <= config[CFG_CREATOR_FEE_DIAMOND]), 147);
        }
        if (key == CFG_CREATOR_FEE_DIAMOND) {
            require(value >= config[CFG_CREATOR_FEE_GOLD] && value <= config[CFG_MAX_CREATOR_PERCENT], 149);
        }
        if (_isAnyTokenMoneyKey(key)) {
            require(uint256(uint128(value)) == value, 124);
        }
        if (key == CFG_MAX_TITLE_LENGTH) {
            require(value > 0 && value <= HARD_MAX_TITLE_LENGTH, 106);
        }
        if (key == CFG_MAX_CONDITIONS_LENGTH) {
            require(value > 0 && value <= HARD_MAX_CONDITIONS_LENGTH, 107);
        }
        if (key == CFG_MAX_OUTCOME_LENGTH) {
            require(value > 0 && value <= HARD_MAX_OUTCOME_LENGTH, 4022);
        }
        if (key == CFG_MAX_CATEGORY_LENGTH) {
            require(value > 0 && value <= HARD_MAX_CATEGORY_LENGTH, 4023);
        }
        if (key == CFG_MAX_SOURCE_LENGTH) {
            require(value > 0 && value <= HARD_MAX_SOURCE_LENGTH, 4024);
        }
        if (key == CFG_VMSHELL_REFILL_THRESHOLD || key == CFG_VMSHELL_REFILL_AMOUNT ||
            key == CFG_PN_INITIAL_BALANCE) {
            require(value > 0 && value <= 1_000_000_000_000 && uint256(uint64(value)) == value, 4025);
        }
        if (key == CFG_AUTO_SETTLEMENT_BATCH_SIZE) {
            require(value > 0 && value <= HARD_MAX_SETTLEMENT_BATCH_SIZE, 4026);
        }
        if (key == CFG_BATCH_TRANSFER_LIMIT) {
            require(value > 0 && value <= HARD_MAX_BATCH_ACTIONS, 4026);
        }
        if (key == CFG_APP_SCREENSHOTS_ENABLED) {
            require(value <= 1, 4027);
        }
        if (key == CFG_RATING_DEFAULT || key == CFG_RATING_MIN_CREATE ||
            key == CFG_RATING_THRESHOLD_BRONZE || key == CFG_RATING_THRESHOLD_SILVER ||
            key == CFG_RATING_THRESHOLD_GOLD) {
            require(value <= 1000, 109);
        }
    }

    function _incomingCurrency(uint32 tokenId) private view returns (uint128) {
        return msg.currencies.exists(tokenId) ? uint128(msg.currencies[tokenId]) : 0;
    }

    // 31.07.2026: защита от случая "прислали правильный токен И заодно другой
    // в том же сообщении" — без этой проверки лишний токен принимался бы
    // молча и оставался на балансе контракта (тот же класс бага, что чинит
    // _refundIncomingFunds для отклонённых вызовов, только для ПРИНЯТЫХ).
    // Тот же принцип, что уже был в _hasUnexpectedBatchCurrencies (строка 634)
    // для пакетных переводов — здесь общая версия для денежных путей события.
    function _hasStrayCurrency(uint32 expectedTokenId) private view returns (bool) {
        if (expectedTokenId != NACKL_ID && _incomingCurrency(NACKL_ID) > 0) return true;
        if (expectedTokenId != SHELL_ID && _incomingCurrency(SHELL_ID) > 0) return true;
        if (expectedTokenId != USDC_ID && _incomingCurrency(USDC_ID) > 0) return true;
        return false;
    }

    // 31.07.2026, Шаг 3 мультитокена: токен конкретного события. Отсутствие
    // записи в eventToken означает событие, созданное ДО этого апгрейда —
    // все такие события были в NACKL, это единственный смысл дефолта.
    function _eventTokenOf(uint64 eventId) private view returns (uint32) {
        return eventToken.exists(eventId) ? eventToken[eventId] : NACKL_ID;
    }

    // Дедлайн приёма ставок хранится в резервном extSlots. Для событий,
    // созданных до появления двух сроков, записи нет — тогда оба срока равны
    // старому deadline и историческая механика остаётся неизменной.
    function _bettingDeadlineSlot(uint64 eventId) private pure returns (uint32) {
        return EXT_SLOT_BETTING_DEADLINE_PREFIX | uint32(eventId);
    }

    function _setBettingDeadline(uint64 eventId, uint32 bettingDeadline) private {
        extSlots[_bettingDeadlineSlot(eventId)] = abi.encode(bettingDeadline);
    }

    function _bettingDeadlineOf(uint64 eventId) private view returns (uint32) {
        uint32 slot = _bettingDeadlineSlot(eventId);
        if (!extSlots.exists(slot)) {
            return events[eventId].deadline;
        }
        (uint32 bettingDeadline) = abi.decode(extSlots[slot], (uint32));
        return bettingDeadline;
    }

    function _creatorTimeoutRewardSlot(uint64 eventId) private pure returns (uint32) {
        return EXT_SLOT_CREATOR_TIMEOUT_REWARD_PREFIX | uint32(eventId);
    }

    function _setCreatorTimeoutReward(uint64 eventId, uint128 rewardPool) private {
        extSlots[_creatorTimeoutRewardSlot(eventId)] = abi.encode(rewardPool);
    }

    function _creatorTimeoutRewardOf(uint64 eventId) private view returns (uint128) {
        uint32 slot = _creatorTimeoutRewardSlot(eventId);
        if (!extSlots.exists(slot)) {
            return 0;
        }
        (uint128 rewardPool) = abi.decode(extSlots[slot], (uint128));
        return rewardPool;
    }

    // Денежные конфиги (залоги/сборы/лимиты ставок/сбор за листинг) хранятся
    // для NACKL по историческим ключам 1..CFG_LAST без изменений, для SHELL и
    // USDC — по тем же базовым ключам со сдвигом. Владелец настраивает их
    // через setConfig теми же самыми base-ключами + CFG_TOKEN_OFFSET_*.
    function _tokenConfigKey(uint32 baseKey, uint32 tokenId) private pure returns (uint32) {
        if (tokenId == SHELL_ID) return baseKey + CFG_TOKEN_OFFSET_SHELL;
        if (tokenId == USDC_ID) return baseKey + CFG_TOKEN_OFFSET_USDC;
        return baseKey;
    }

    // Список базовых денежных ключей, для которых вообще имеет смысл
    // токен-сдвинутый вариант — остальные конфиги (рейтинг, тайминги, лимиты
    // длины текста и т.д.) от токена не зависят и сдвигов не имеют.
    function _isTokenMoneyBaseKey(uint32 baseKey) private pure returns (bool) {
        return baseKey == CFG_DEPOSIT_LOW || baseKey == CFG_DEPOSIT_MID || baseKey == CFG_DEPOSIT_HIGH || baseKey == CFG_DEPOSIT_DIAMOND ||
            baseKey == CFG_EVENT_CREATION_FEE || baseKey == CFG_PRIVATE_BET_CREATION_FEE ||
            baseKey == CFG_MIN_BET || baseKey == CFG_MAX_BET || baseKey == CFG_SECONDARY_LISTING_FEE;
    }

    // Токен-сдвинутый ключ (SHELL/USDC) в любом месте контракта, где нужно
    // проверить "это один из денежных ключей, возможно со сдвигом" — общая
    // версия для setConfig и для проверки диапазона uint128 в _validateConfigValue.
    function _isAnyTokenMoneyKey(uint32 key) private pure returns (bool) {
        if (_isTokenMoneyBaseKey(key)) {
            return true;
        }
        if (key >= CFG_TOKEN_OFFSET_SHELL && key <= CFG_TOKEN_OFFSET_SHELL + CFG_LAST) {
            return _isTokenMoneyBaseKey(key - CFG_TOKEN_OFFSET_SHELL);
        }
        if (key >= CFG_TOKEN_OFFSET_USDC && key <= CFG_TOKEN_OFFSET_USDC + CFG_LAST) {
            return _isTokenMoneyBaseKey(key - CFG_TOKEN_OFFSET_USDC);
        }
        return false;
    }

    // setConfig/getConfig принимают либо обычный ключ 1..CFG_LAST, либо
    // токен-сдвинутый вариант одного из денежных ключей выше.
    function _isValidConfigKey(uint32 key) private pure returns (bool) {
        if (key >= CFG_DEPOSIT_LOW && key <= CFG_LAST) {
            return true;
        }
        return _isAnyTokenMoneyKey(key);
    }

    function _loadFwdPrices() private pure returns (FwdPrices) {
        optional(TvmCell) cfgOpt = tvm.rawConfigParam(CONFIG_PARAM_FWD_PRICES_WC);
        require(cfgOpt.hasValue(), 4013);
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

    function _estimateStateInitFwdFee(TvmCell stateInit) private pure returns (uint128) {
        return _estimateFwdFee(stateInit);
    }

    // Поиск по имени без учёта регистра: kash, Kash и KASH находят один кошелёк.
    function getAddressByWalletName(string walletName) external view returns (address) {
        if (!_isValidName(walletName)) return address(0);
        uint256 key = _nameKey(walletName);
        return walletNameOwner.exists(key) ? walletNameOwner[key] : address(0);
    }

    function isWalletNameAvailable(string walletName) external view returns (
        bool available,
        address owner,
        uint16 reason
    ) {
        if (!_isValidName(walletName)) {
            return (false, address(0), 112);
        }
        uint256 key = _nameKey(walletName);
        if (walletNameOwner.exists(key)) {
            return (false, walletNameOwner[key], 114);
        }
        return (true, address(0), 0);
    }

    // Ключ имени в реестре: sha256 от имени маленькими буквами. Вызывать только для
    // имён, прошедших _isValidName (3–20 знаков ASCII), — тогда хватает одной ячейки.
    function _nameKey(string name) private pure returns (uint256) {
        bytes data = bytes(name);
        TvmBuilder b;
        for (uint32 i = 0; i < data.length; i++) {
            uint8 c = uint8(data[i]);
            if (c >= 65 && c <= 90) c += 32;
            b.store(c);
        }
        return sha256(b.toSlice());
    }

    // Возврат сообщения, отправленного маркетом (20.11.2026). Обрабатывается ОДИН случай:
    // сорвалось создание кошелька при активации — тогда имя снимается и неудачная попытка
    // не засчитывается в дневной лимит. Все прочие возвраты (выплаты, переводы)
    // остаются как раньше: деньги просто возвращаются на баланс маркета.
    onBounce(TvmSlice body) external {
        if (!_isWalletDeployBounce(body)) return;
        address wallet = msg.sender;
        string name = walletNamesByAddress[wallet];
        if (bytes(name).length == 0) return;
        uint256 key = _nameKey(name);
        if (walletNameOwner.exists(key) && walletNameOwner[key] == wallet) {
            delete walletNameOwner[key];
        }
        delete walletNamesByAddress[wallet];
        if (extSlots.exists(EXT_SLOT_WALLET_REGISTRAR)) {
            (uint256 registrarPubkey, TvmCell walletCode, uint32 dailyLimit,
                uint128 initialBalance, uint32 quotaDay, uint64 usedToday) = abi.decode(
                extSlots[EXT_SLOT_WALLET_REGISTRAR], (uint256, TvmCell, uint32, uint128, uint32, uint64));
            if (quotaDay == uint32(block.timestamp / 1 days) && usedToday > 0) {
                extSlots[EXT_SLOT_WALLET_REGISTRAR] = abi.encode(registrarPubkey, walletCode,
                    dailyLimit, initialBalance, quotaDay, usedToday - 1);
            }
        }
        emit WalletActivationRolledBack(wallet, name);
    }

    // Вернулась ли команда «создать кошелёк» (вызов конструктора PrivateNoteV3).
    // Где лежит номер функции, зависит от настроек сети: либо в начале body
    // (первые 256 бит исходного сообщения), либо полное сообщение — в первой ссылке.
    // Проверяем оба варианта.
    function _isWalletDeployBounce(TvmSlice body) private pure returns (bool) {
        uint32 id = abi.functionId(PrivateNoteV3);
        if (body.bits() >= 32 && body.preload(uint32) == id) return true;
        if (body.refs() > 0) {
            TvmSlice full = body.preloadRef().toSlice();
            if (full.bits() >= 32 && full.preload(uint32) == id) return true;
        }
        return false;
    }

    // Identity/key registry для гибридного мессенджера (PM5.md, раздел 5.1).
    // Любой пользователь может установить/обновить свой публичный ключ
    // мессенджера в любой момент — сообщения и файлы хранятся на сервере,
    // здесь только запись доверия: ключ + время последнего обновления.
    function setMessengerKey(uint256 pubKey) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(pubKey != 0, 140);
        messengerPubKeys[msg.sender] = pubKey;
        messengerKeyUpdatedAt[msg.sender] = uint32(block.timestamp);
        emit MessengerKeyUpdated(msg.sender, pubKey, uint32(block.timestamp));
            getTokens();
    }

    function getMessengerKey(address user) external view returns (uint256 pubKey, uint32 updatedAt) {
        return (messengerPubKeys[user], messengerKeyUpdatedAt[user]);
    }

    function _isValidName(string name) private pure returns (bool) {
        bytes data = bytes(name);
        if (data.length < 3 || data.length > 20) {
            return false;
        }
        for (uint32 i = 0; i < data.length; i++) {
            bytes1 c = data[i];
            bool isDigit = c >= bytes1("0") && c <= bytes1("9");
            bool isUpper = c >= bytes1("A") && c <= bytes1("Z");
            bool isLower = c >= bytes1("a") && c <= bytes1("z");
            bool isExtra = c == bytes1("_") || c == bytes1("-");
            if (!isDigit && !isUpper && !isLower && !isExtra) {
                return false;
            }
        }
        return true;
    }

    function _utf8Length(string value) private pure returns (uint16) {
        bytes data = bytes(value);
        uint16 count = 0;
        for (uint32 i = 0; i < data.length; i++) {
            if ((uint8(data[i]) & 0xC0) != 0x80) {
                count += 1;
            }
        }
        return count;
    }

    function _isUserBlocked(address user) private view returns (bool) {
        if (!creatorStats.exists(user)) {
            return false;
        }
        CreatorStats stats = creatorStats[user];
        return stats.permanentBan || stats.tempBanUntil > uint32(block.timestamp);
    }

    // Ранг по рейтингу: 0 Бронза, 1 Серебро, 2 Золото, 3 Даймонд. Единственный источник
    // порогов — настройки администратора (24 Серебро, 25 Золото, 68 Даймонд).
    function _rankOf(uint32 rep) private view returns (uint8) {
        if (config.exists(CFG_RATING_THRESHOLD_DIAMOND) && config[CFG_RATING_THRESHOLD_DIAMOND] > 0
            && rep >= uint32(config[CFG_RATING_THRESHOLD_DIAMOND])) {
            return 3;
        }
        if (rep >= uint32(config[CFG_RATING_THRESHOLD_GOLD])) {
            return 2;
        }
        if (rep >= uint32(config[CFG_RATING_THRESHOLD_SILVER])) {
            return 1;
        }
        return 0;
    }

    // Залог создателя по рангу (10.11.2026; раньше — по зашитым порогам 300/700):
    // Бронза → ключ 1, Серебро → 2, Золото → 3, Даймонд → 70 (пока не задан — как Золото).
    function _getDepositFor(address creator, EventConfigSnapshot snap, uint32 tokenId) private view returns (uint128) {
        uint32 rep = creatorStats.exists(creator) ? creatorStats[creator].reputation : uint32(config[CFG_RATING_DEFAULT]);
        uint8 rank = _rankOf(rep);
        if (rank == 3) {
            uint32 key = _tokenConfigKey(CFG_DEPOSIT_DIAMOND, tokenId);
            return config.exists(key) ? uint128(config[key]) : snap.depositHigh;
        }
        if (rank == 2) {
            return snap.depositHigh;
        }
        if (rank == 1) {
            return snap.depositMid;
        }
        return snap.depositLow;
    }

    // 31.07.2026, Шаг 3 мультитокена: параметр tokenId — денежные поля снимка
    // (залоги/сборы/лимиты ставок) читаются по ключам, сдвинутым под нужный
    // токен (_tokenConfigKey), остальные (проценты, тайминги, рейтинг) от
    // токена не зависят и остаются глобальными.
    function _snapshotConfig(uint32 tokenId) private view returns (EventConfigSnapshot) {
        return EventConfigSnapshot(
            uint128(config[_tokenConfigKey(CFG_EVENT_CREATION_FEE, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_PRIVATE_BET_CREATION_FEE, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_MIN_BET, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_MAX_BET, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_DEPOSIT_LOW, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_DEPOSIT_MID, tokenId)]),
            uint128(config[_tokenConfigKey(CFG_DEPOSIT_HIGH, tokenId)]),
            uint8(config[CFG_PLATFORM_PERCENT]),
            uint8(config[CFG_MAX_CREATOR_PERCENT]),
            uint32(config[CFG_TIMEOUT_PERIOD]),
            uint32(config[CFG_COOLING_PERIOD]),
            uint32(config[CFG_DISPUTE_WINDOW]),
            uint32(config[CFG_RATING_BONUS_HONEST]),
            uint32(config[CFG_RATING_PENALTY_RESOLVE]),
            uint32(config[CFG_RATING_PENALTY_REFUND]),
            uint32(config[CFG_RATING_PENALTY_MILD]),
            uint32(config[CFG_RATING_PENALTY_FRAUD]),
            uint32(config[CFG_RATING_PENALTY_TIMEOUT]),
            uint32(config[CFG_RATING_MIN_CREATE]),
            uint8(config[CFG_MAX_ACTIVE_EVENTS]),
            uint128(config[_tokenConfigKey(CFG_SECONDARY_LISTING_FEE, tokenId)]),
            uint8(config[CFG_SECONDARY_SALE_PERCENT])
        );
    }

    function createEvent(
        string title,
        string outcome1,
        string outcome2,
        string category,
        string sources,
        string conditions,
        uint32 deadline,
        bool wantsFee,
        bool isPrivate,
        address opponent,
        uint8 creatorOutcome,
        uint32 betToken
    ) external {
        // Совместимость со старыми APK: у созданного этим методом события
        // приём ставок и само событие заканчиваются одновременно.
        _createEvent(
            title, outcome1, outcome2, category, sources, conditions,
            deadline, deadline, wantsFee, isPrivate, opponent,
            creatorOutcome, betToken
        );
    }

    // Новая совместимая точка создания: первичный приём ставок закрывается
    // раньше, а вторичный рынок продолжает работать до deadline события.
    function createEventWithBettingDeadline(
        string title,
        string outcome1,
        string outcome2,
        string category,
        string sources,
        string conditions,
        uint32 bettingDeadline,
        uint32 deadline,
        bool wantsFee,
        bool isPrivate,
        address opponent,
        uint8 creatorOutcome,
        uint32 betToken
    ) external {
        _createEvent(
            title, outcome1, outcome2, category, sources, conditions,
            bettingDeadline, deadline, wantsFee, isPrivate, opponent,
            creatorOutcome, betToken
        );
    }

    function _createEvent(
        string title,
        string outcome1,
        string outcome2,
        string category,
        string sources,
        string conditions,
        uint32 bettingDeadline,
        uint32 deadline,
        bool wantsFee,
        bool isPrivate,
        address opponent,
        uint8 creatorOutcome,
        uint32 betToken
    ) private {
        // Заплатка B (12.07.2026, PM5_GAS_TEST_LOG.md шаг №1): tvm.accept() первой
        // строкой — раньше эта функция вообще не принимала газ из собственного
        // баланса контракта, весь лимит зависел ТОЛЬКО от value, присланного
        // пользователем (см. PM5.md §12.5-12.6 — серия тестов с exit_code -14).
        tvm.accept();
        uint32 nowTs = uint32(block.timestamp);
        if (bytes(walletNamesByAddress[msg.sender]).length == 0 || !_consumeUserCooldown(msg.sender) ||
            MARKET_PAUSED || !EVENT_CREATION_ENABLED ||
            _isUserBlocked(msg.sender) || bytes(title).length == 0 || bytes(category).length == 0 ||
            _utf8Length(title) > uint16(config[CFG_MAX_TITLE_LENGTH]) ||
            _utf8Length(conditions) > uint16(config[CFG_MAX_CONDITIONS_LENGTH]) ||
            _utf8Length(category) > uint16(config[CFG_MAX_CATEGORY_LENGTH]) ||
            _utf8Length(sources) > uint16(config[CFG_MAX_SOURCE_LENGTH]) ||
            bettingDeadline <= nowTs || bettingDeadline > deadline ||
            deadline <= nowTs || deadline - nowTs < uint32(config[CFG_MIN_EVENT_DURATION]) ||
            deadline - nowTs > uint32(config[CFG_MAX_EVENT_DURATION]) ||
            bytes(outcome1).length == 0 || bytes(outcome2).length == 0 ||
            _utf8Length(outcome1) > uint16(config[CFG_MAX_OUTCOME_LENGTH]) ||
            _utf8Length(outcome2) > uint16(config[CFG_MAX_OUTCOME_LENGTH]) ||
            sha256(outcome1) == sha256(outcome2) ||
            activeEventCount[msg.sender] >= uint8(config[CFG_MAX_ACTIVE_EVENTS]) ||
            (betToken != NACKL_ID && betToken != SHELL_ID && betToken != USDC_ID)) {
            _rejectIncoming(130);
            return;
        }
        if (_hasStrayCurrency(betToken)) {
            _rejectIncoming(137);
            return;
        }

        EventConfigSnapshot snap = _snapshotConfig(betToken);
        uint32 currentRating = creatorStats.exists(msg.sender)
            ? creatorStats[msg.sender].reputation
            : uint32(config[CFG_RATING_DEFAULT]);
        if (currentRating < snap.ratingMinCreate) {
            _rejectIncoming(132);
            return;
        }

        // Комиссия создателя больше не вводится вручную — если wantsFee включён,
        // процент жёстко берётся по рангу рейтинга на момент создания события
        // (Бронза/Серебро/Золото, CFG_CREATOR_FEE_*). Если wantsFee = false,
        // создатель осознанно отказывается от своей доли (0%).
        uint8 creatorFeePercent = 0;
        if (wantsFee) {
            uint8 rank = _rankOf(currentRating);
            if (rank == 3) {
                creatorFeePercent = uint8(config.exists(CFG_CREATOR_FEE_DIAMOND) ? config[CFG_CREATOR_FEE_DIAMOND] : config[CFG_CREATOR_FEE_GOLD]);
            } else if (rank == 2) {
                creatorFeePercent = uint8(config[CFG_CREATOR_FEE_GOLD]);
            } else if (rank == 1) {
                creatorFeePercent = uint8(config[CFG_CREATOR_FEE_SILVER]);
            } else {
                creatorFeePercent = uint8(config[CFG_CREATOR_FEE_BRONZE]);
            }
        }

        uint128 sent = uint128(msg.currencies[betToken]);
        uint128 depositRequired = 0;
        uint128 feeRequired = isPrivate ? snap.privateBetCreationFee : snap.eventCreationFee;
        uint128 privateStake = 0;

        if (isPrivate) {
            if (!PRIVATE_BETS_ENABLED || opponent == address(0) ||
                opponent == msg.sender ||
                (creatorOutcome != 1 && creatorOutcome != 2) || bytes(sources).length == 0) {
                _rejectIncoming(133);
                return;
            }
            privateStake = sent > feeRequired ? sent - feeRequired : 0;
            if (privateStake < snap.minBet || (snap.maxBet > 0 && privateStake > snap.maxBet)) {
                _rejectIncoming(134);
                return;
            }
            depositRequired = _getDepositFor(msg.sender, snap, betToken);
            depositRequired = (depositRequired / 2) * 2;
        } else {
            depositRequired = _getDepositFor(msg.sender, snap, betToken);
            if (sent < feeRequired + depositRequired) {
                _rejectIncoming(135);
                return;
            }
        }

        uint64 eventId = nextEventId++;
        uint8 opponentOutcome = creatorOutcome == 1 ? 2 : 1;
        events[eventId].id = eventId;
        events[eventId].creator = msg.sender;
        events[eventId].opponent = opponent;
        events[eventId].createdAt = uint32(block.timestamp);
        events[eventId].deadline = deadline;
        events[eventId].resolveBy = deadline + snap.timeoutPeriod;
        events[eventId].status = isPrivate ? STATUS_WAIT_OPPONENT : STATUS_OPEN;
        events[eventId].outcomeCount = OUTCOME_COUNT;
        events[eventId].winner = NO_OUTCOME;
        events[eventId].pendingWinner = NO_OUTCOME;
        events[eventId].creatorOutcome = creatorOutcome;
        events[eventId].opponentOutcome = opponentOutcome;
        events[eventId].creatorFeePercent = creatorFeePercent;
        events[eventId].refundMode = REFUND_NONE;
        events[eventId].isPrivate = isPrivate;
        events[eventId].creatorDeposit = isPrivate ? 0 : depositRequired;
        events[eventId].requiredPublicDeposit = depositRequired;
        events[eventId].createdConfigVersion = configVersion;
        events[eventId].title = title;
        events[eventId].category = category;
        events[eventId].sources = sources;
        events[eventId].conditions = conditions;
        eventConfigs[eventId] = snap;
        eventToken[eventId] = betToken;
        _setBettingDeadline(eventId, bettingDeadline);

        outcomeNames[eventId][1] = outcome1;
        outcomeNames[eventId][2] = outcome2;

        // Раньше creatorStats с дефолтным рейтингом заводился в registerNickname
        // (убран 08.07.2026 — PM5.md §4.2). Теперь это единственная точка, где
        // у пользователя впервые появляется статистика, поэтому инициализируем
        // её здесь до первой мутации, иначе reputation зайдёт нулём вместо
        // CFG_RATING_DEFAULT.
        if (!creatorStats.exists(msg.sender)) {
            creatorStats[msg.sender] = CreatorStats(
                0,
                0,
                0,
                0,
                0,
                0,
                uint32(config[CFG_RATING_DEFAULT]),
                0,
                false
            );
        }

        createdEventIds[msg.sender].push(eventId);
        creatorStats[msg.sender].eventsTotal += 1;
        activeEventCount[msg.sender] += 1;

        if (isPrivate) {
            invitationIds[opponent].push(eventId);
            _createBetPosition(eventId, msg.sender, creatorOutcome, privateStake, 1);
            privateOutcomePools[eventId][creatorOutcome] += privateStake;
            privateOutcomeBetCount[eventId][creatorOutcome] += 1;
            events[eventId].privatePool = privateStake;
            events[eventId].totalPool = privateStake;
            events[eventId].participantCount = 1;
            hasParticipated[eventId][msg.sender] = true;
            if (sent > feeRequired + privateStake) {
                _sendCurrency(msg.sender, betToken, sent - feeRequired - privateStake);
            }
        } else {
            if (feeRequired > 0) {
                _sendPlatformRevenue(eventId, feeRequired, betToken);
                _emitMarketPayment(eventId, betToken, revenueAddress, feeRequired, PAYMENT_CREATION_FEE);
            }
            if (sent > feeRequired + depositRequired) {
                _sendCurrency(msg.sender, betToken, sent - feeRequired - depositRequired);
            }
        }

        if (isPrivate && feeRequired > 0) {
            _sendPlatformRevenue(eventId, feeRequired, betToken);
            _emitMarketPayment(eventId, betToken, revenueAddress, feeRequired, PAYMENT_CREATION_FEE);
        }

        emit EventCreated(eventId, msg.sender, isPrivate, deadline);
        getTokens();
    }

    function acceptInvitation(uint64 eventId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (bytes(walletNamesByAddress[msg.sender]).length == 0 || !_consumeUserCooldown(msg.sender) ||
            !events.exists(eventId) || MARKET_PAUSED) {
            _rejectIncoming(160);
            return;
        }
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        if (!e.isPrivate || e.status != STATUS_WAIT_OPPONENT || e.inviteAccepted ||
            msg.sender != e.opponent || uint32(block.timestamp) >= _bettingDeadlineOf(eventId)) {
            _rejectIncoming(161);
            return;
        }
        uint32 token = _eventTokenOf(eventId);
        if (_hasStrayCurrency(token)) {
            _rejectIncoming(166);
            return;
        }

        uint128 requiredStake = e.privatePool;
        uint128 sent = _incomingCurrency(token);
        if (sent < requiredStake) {
            _rejectIncoming(165);
            return;
        }

        events[eventId].inviteAccepted = true;
        events[eventId].status = STATUS_OPEN;
        events[eventId].privatePool += requiredStake;
        events[eventId].totalPool += requiredStake;
        events[eventId].participantCount = 2;
        hasParticipated[eventId][msg.sender] = true;

        _createBetPosition(eventId, msg.sender, e.opponentOutcome, requiredStake, 1);
        privateOutcomePools[eventId][e.opponentOutcome] += requiredStake;
        privateOutcomeBetCount[eventId][e.opponentOutcome] += 1;

        if (sent > requiredStake) {
            _sendCurrency(msg.sender, token, sent - requiredStake);
        }

        emit InvitationAccepted(eventId, msg.sender, requiredStake);
        getTokens();
    }

    function rejectInvitation(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 170);
        MarketEvent e = events[eventId];
        require(e.isPrivate, 171);
        require(msg.sender == e.opponent, 172);
        require(!e.inviteAccepted, 173);
        require(e.status == STATUS_WAIT_OPPONENT, 174);

        events[eventId].status = STATUS_CANCELLED;
        events[eventId].refundMode = REFUND_INVITE_REJECT;
        activeEventCount[e.creator] = activeEventCount[e.creator] > 0 ? activeEventCount[e.creator] - 1 : 0;
        creatorStats[e.creator].eventsCancelled += 1;

        emit InvitationRejected(eventId, msg.sender);
        emit EventCancelled(eventId, REFUND_INVITE_REJECT);
        // 10.11.2026: как и во всех остальных путях отмены — сразу вернуть ставку создателю,
        // иначе она ждала ручного «Вернуть» (найдено на событии №28).
        _runAutoSettlement(eventId, _autoSettlementBatchSize());
        getTokens();
    }

    function requestPublication(uint64 eventId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (!_consumeUserCooldown(msg.sender) || !events.exists(eventId) ||
            MARKET_PAUSED || !PRIVATE_PUBLISH_ENABLED) {
            _rejectIncoming(180);
            return;
        }
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        if (!e.isPrivate || !e.inviteAccepted || e.isPublished ||
            (msg.sender != e.creator && msg.sender != e.opponent) ||
            e.status != STATUS_OPEN || uint32(block.timestamp) >= _bettingDeadlineOf(eventId)) {
            _rejectIncoming(182);
            return;
        }
        uint32 token = _eventTokenOf(eventId);
        if (_hasStrayCurrency(token)) {
            _rejectIncoming(183);
            return;
        }

        uint128 halfDeposit = e.requiredPublicDeposit / 2;
        uint128 sent = _incomingCurrency(token);
        if (sent < halfDeposit) {
            _rejectIncoming(187);
            return;
        }

        if (msg.sender == e.creator) {
            if (e.creatorPublicationApproved) {
                _rejectIncoming(188);
                return;
            }
            events[eventId].creatorPublicationApproved = true;
            events[eventId].creatorPublicationDeposit = halfDeposit;
        } else {
            if (e.opponentPublicationApproved) {
                _rejectIncoming(189);
                return;
            }
            events[eventId].opponentPublicationApproved = true;
            events[eventId].opponentPublicationDeposit = halfDeposit;
        }

        if (events[eventId].creatorPublicationApproved && events[eventId].opponentPublicationApproved) {
            events[eventId].isPublished = true;
            // Частное пари стало публичным: создатели получают комиссию 1% с
            // публичного пула (со ставок посторонних участников). Значение жёстко
            // 1% — выбора нет, поэтому согласовывать нечего (решено 22.07.2026,
            // §7.8 плана). Делится 50/50 между обоими создателями в _settlePublicFees.
            events[eventId].creatorFeePercent = 1;
        }
        if (sent > halfDeposit) {
            _sendCurrency(msg.sender, token, sent - halfDeposit);
        }
        if (events[eventId].isPublished) {
            emit PrivateBetPublished(eventId);
        }
        getTokens();
    }

    function placeBet(uint64 eventId, uint8 outcomeIndex) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (bytes(walletNamesByAddress[msg.sender]).length == 0 || !_consumeUserCooldown(msg.sender) ||
            !events.exists(eventId) || MARKET_PAUSED ||
            !BETTING_ENABLED) {
            _rejectIncoming(190);
            return;
        }
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        if (e.status != STATUS_OPEN || outcomeIndex < 1 || outcomeIndex > e.outcomeCount ||
            uint32(block.timestamp) >= _bettingDeadlineOf(eventId)) {
            _rejectIncoming(192);
            return;
        }

        if (e.isPrivate && (!e.isPublished || msg.sender == e.creator || msg.sender == e.opponent)) {
            _rejectIncoming(196);
            return;
        }
        uint32 token = _eventTokenOf(eventId);
        if (_hasStrayCurrency(token)) {
            _rejectIncoming(197);
            return;
        }

        EventConfigSnapshot snap = eventConfigs[eventId];
        uint128 amount = _incomingCurrency(token);
        if (amount < snap.minBet || (snap.maxBet > 0 && amount > snap.maxBet)) {
            _rejectIncoming(198);
            return;
        }

        _createBetPosition(eventId, msg.sender, outcomeIndex, amount, 2);
        publicOutcomePools[eventId][outcomeIndex] += amount;
        if (!e.isPrivate && msg.sender == e.creator) {
            publicOutcomePools[eventId][CREATOR_STAKE_TOTAL_INDEX] += amount;
        }
        publicOutcomeBetCount[eventId][outcomeIndex] += 1;
        events[eventId].publicPool += amount;
        events[eventId].totalPool += amount;
        if (!hasParticipated[eventId][msg.sender]) {
            hasParticipated[eventId][msg.sender] = true;
            events[eventId].participantCount += 1;
        }
        getTokens();
    }

    function resolveEvent(uint64 eventId, uint8 winner) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 210);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(msg.sender == e.creator, 211);
        require(!e.isPrivate, 212);
        require(e.status == STATUS_OPEN, 213);
        require(uint32(block.timestamp) >= e.deadline, 214);
        require(uint32(block.timestamp) <= e.resolveBy, 215);
        require(winner >= 1 && winner <= e.outcomeCount, 216);

        // Событие не состоялось: ставки были, но все пришлись на один исход —
        // второй остался пустым. Выплата невозможна ни при каком объявленном
        // победителе: победил исход со ставками — выигрыш платить не из чего
        // (проигравшей стороны нет), победил пустой исход — проигранные ставки
        // некому передать. Это не вина создателя и не мошенничество: просто
        // рынок не сложился, никто не встал на другую сторону. Поэтому полный
        // рефанд участникам без комиссий (STATUS_CANCELLED в
        // _calculatePositionPayout возвращает ставку целиком, а _settlePublicFees
        // здесь не вызывается вовсе), залог создателю возвращается, рейтинг не
        // трогаем.
        //
        // До 31.07.2026 здесь была ветка REFUND_EMPTY_WINNER: она ловила только
        // случай "победил пустой исход" и наказывала создателя как за
        // мошенничество (конфискация залога + ratingPenaltyFraud), а зеркальный
        // случай "победил единственный исход со ставками" вообще не ловила —
        // участники получали свои же деньги назад, но за вычетом комиссий.
        if (e.publicPool > 0
            && (publicOutcomePools[eventId][1] == 0 || publicOutcomePools[eventId][2] == 0)) {
            events[eventId].status = STATUS_CANCELLED;
            events[eventId].refundMode = REFUND_NO_MARKET;
            _returnEventDeposits(eventId);
            creatorStats[e.creator].eventsCancelled += 1;
            if (activeEventCount[e.creator] > 0) {
                activeEventCount[e.creator] -= 1;
            }
            emit EventCancelled(eventId, REFUND_NO_MARKET);
            _runAutoSettlement(eventId, _autoSettlementBatchSize());
            getTokens();
            return;
        }

        events[eventId].winner = winner;
        events[eventId].status = STATUS_COOLING;
        events[eventId].coolingEnd = uint32(block.timestamp) + eventConfigs[eventId].coolingPeriod;
        emit ResultAnnounced(eventId, winner, events[eventId].coolingEnd);
        getTokens();
    }

    function proposePrivateResult(uint64 eventId, uint8 winner) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 220);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(e.isPrivate, 221);
        require(e.inviteAccepted, 222);
        require(msg.sender == e.creator || msg.sender == e.opponent, 223);
        require(e.status == STATUS_OPEN, 224);
        require(uint32(block.timestamp) >= e.deadline, 224);
        require(uint32(block.timestamp) <= e.resolveBy, 225);
        require(winner == 1 || winner == 2, 225);
        require(e.pendingWinner == NO_OUTCOME, 226);

        events[eventId].pendingWinner = winner;
        events[eventId].privateResultProposer = msg.sender;
        // v12 (22.11.2026), «молчание = согласие»: второй стороне — полное время
        // на ответ от момента предложения (то же «время на результат» события).
        // Если к новому resolveBy она не подтвердила и не оспорила, предложение
        // принимается (_handleResolveTimeout). Так нельзя предложить результат
        // в последнюю минуту, а проигравший не может уйти от проигрыша молчанием.
        uint32 responseBy = uint32(block.timestamp) + eventConfigs[eventId].timeoutPeriod;
        if (responseBy > e.resolveBy) {
            events[eventId].resolveBy = responseBy;
        }
        events[eventId].creatorPrivateResultApproved = msg.sender == e.creator;
        events[eventId].opponentPrivateResultApproved = msg.sender == e.opponent;
        emit ResultProposed(eventId, msg.sender, winner);
        getTokens();
    }

    function confirmPrivateResult(uint64 eventId, uint8 winner) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 230);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(e.isPrivate, 231);
        require(e.pendingWinner == winner, 232);
        require(msg.sender == e.creator || msg.sender == e.opponent, 233);
        require(msg.sender != e.privateResultProposer, 234);
        require(e.status == STATUS_OPEN, 235);

        if (msg.sender == e.creator) {
            events[eventId].creatorPrivateResultApproved = true;
        } else {
            events[eventId].opponentPrivateResultApproved = true;
        }

        if (events[eventId].creatorPrivateResultApproved && events[eventId].opponentPrivateResultApproved) {
            _acceptPrivateResult(eventId, winner, _autoSettlementBatchSize());
        }
        getTokens();
    }

    // Принять результат частного пари: обе стороны согласны или (v12) вторая
    // сторона промолчала до resolveBy. Один код для обоих путей — итог,
    // выплаты, комиссии и записи в истории совпадают.
    function _acceptPrivateResult(uint64 eventId, uint8 winner, uint16 maxPositions) private {
        events[eventId].winner = winner;
        // Опубликованное частное пари: приватный пул (ставки самих создателей)
        // всегда двусторонний и считается как обычно, а вот публичный пул —
        // это обычный рынок, и к нему применяется то же правило, что в
        // resolveEvent: если все публичные ставки пришлись на один исход,
        // рынок не сложился → публичный пул возвращается целиком без комиссий
        // (31.07.2026; раньше проверялся только пустой пул победителя).
        if (events[eventId].publicPool > 0
            && (publicOutcomePools[eventId][1] == 0 || publicOutcomePools[eventId][2] == 0)) {
            events[eventId].refundPublicPool = true;
        }
        if (events[eventId].isPublished && events[eventId].publicPool > 0) {
            events[eventId].status = STATUS_COOLING;
            events[eventId].coolingEnd = uint32(block.timestamp) + eventConfigs[eventId].coolingPeriod;
            emit ResultAnnounced(eventId, winner, events[eventId].coolingEnd);
        } else {
            events[eventId].status = STATUS_RESOLVED;
            events[eventId].payWinnersEnabled = true;
            _finishHonestResolution(eventId);
            emit EventResolved(eventId, winner, true);
            _runAutoSettlement(eventId, maxPositions);
        }
    }

    // Истёк срок объявления результата (status OPEN, now > resolveBy).
    // v12: у частного пари с предложенным результатом — принять предложение
    // («молчание = согласие»); иначе — прежний тайм-аут создателя.
    function _handleResolveTimeout(uint64 eventId, uint16 maxPositions) private {
        MarketEvent e = events[eventId];
        if (e.isPrivate && e.inviteAccepted && e.pendingWinner != NO_OUTCOME) {
            _acceptPrivateResult(eventId, e.pendingWinner, maxPositions);
            return;
        }
        _applyCreatorTimeoutWithSettlementBudget(eventId, maxPositions);
    }

    function disputePrivateResult(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 240);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(e.isPrivate, 241);
        require(msg.sender == e.creator || msg.sender == e.opponent, 242);
        require(e.pendingWinner != NO_OUTCOME, 243);
        require(msg.sender != e.privateResultProposer, 245);
        require(e.status == STATUS_OPEN, 244);
        _openDispute(eventId, msg.sender, "private_result_disagreement");
        getTokens();
    }

    function finalizeEvent(uint64 eventId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 250);
        _syncEvent(eventId);
        if (events[eventId].status == STATUS_CANCELLED) {
            _refundIncomingFunds();
            return;
        }
        require(events[eventId].status == STATUS_RESOLVED, 251);
        getTokens();
    }

    function openDispute(uint64 eventId, string comment) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 260);
        require(_utf8Length(comment) <= HARD_MAX_DISPUTE_COMMENT_LENGTH, 264);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(!e.isPrivate || e.isPublished, 261);
        require(e.status == STATUS_COOLING, 262);
        require((e.isPrivate || msg.sender != e.creator) && _userHasAnyPosition(eventId, msg.sender), 263);
        _openDispute(eventId, msg.sender, comment);
        getTokens();
    }

    function triggerTimeout(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 270);
        MarketEvent e = events[eventId];
        require(e.status == STATUS_OPEN || e.status == STATUS_WAIT_OPPONENT, 271);

        if (e.status == STATUS_WAIT_OPPONENT) {
            require(uint32(block.timestamp) > _bettingDeadlineOf(eventId), 272);
            _cancelExpiredInvitation(eventId);
            getTokens();
            return;
        }

        require(uint32(block.timestamp) > e.resolveBy, 273);
        _handleResolveTimeout(eventId, _autoSettlementBatchSize());
        getTokens();
    }

    function cancelEvent(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 280);
        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        require(msg.sender == e.creator, 281);
        require(e.status == STATUS_OPEN || e.status == STATUS_WAIT_OPPONENT, 282);

        if (e.isPrivate && !e.inviteAccepted) {
            require(uint32(block.timestamp) < e.deadline, 283);
            events[eventId].status = STATUS_CANCELLED;
            events[eventId].refundMode = REFUND_INVITE_REJECT;
        } else {
            // Авторефанд (12.07.2026, PM5_GAS_TEST_LOG.md шаг №4): раньше отмена
            // события без единой ставки была возможна только ДО дедлайна — после
            // него у создателя не оставалось способа вернуть залог (оставалось
            // только "Объявить результат", но распределять нечего — пул пуст).
            // Проверка дедлайна для этой ветки убрана: раз ставок нет (totalPool==0,
            // условие ниже), деньги некому проигрывать, отмена безопасна в любой момент.
            require(e.totalPool == 0, 284);
            events[eventId].status = STATUS_CANCELLED;
            events[eventId].refundMode = REFUND_ADMIN_FORCE;
            _returnEventDeposits(eventId);
        }

        creatorStats[e.creator].eventsCancelled += 1;
        if (activeEventCount[e.creator] > 0) {
            activeEventCount[e.creator] -= 1;
        }
        emit EventCancelled(eventId, events[eventId].refundMode);
        _runAutoSettlement(eventId, _autoSettlementBatchSize());
        getTokens();
    }

    function adminResolve(
        uint64 eventId,
        bool refundAll,
        bool returnDeposit,
        bool confiscateDeposit,
        uint8 publicationFault,
        bool skipRatingPenalty,
        uint32 ratingPenalty,
        bool payWinners,
        uint8 winner,
        uint32 tempBanDays,
        bool emitWarning,
        bool permanentBan,
        bool freezePayouts,
        string comment
    ) external onlyOwner {
        tvm.accept();
        require(events.exists(eventId), 290);
        require(!(refundAll && payWinners), 291);
        require(!(returnDeposit && confiscateDeposit), 292);
        require(publicationFault <= 3, 293);
        require(!(freezePayouts && (refundAll || payWinners || returnDeposit || confiscateDeposit || publicationFault != 0)), 294);
        require(refundAll || payWinners || freezePayouts, 294);
        require(!(skipRatingPenalty && ratingPenalty > 0), 295);
        require(tempBanDays <= 3650, 296);
        require(_utf8Length(comment) <= HARD_MAX_ADMIN_COMMENT_LENGTH, 299);
        require((tempBanDays == 0 && !permanentBan) || _utf8Length(comment) > 0, 299);

        _syncEvent(eventId);
        MarketEvent e = events[eventId];
        if (e.status == STATUS_CANCELLED || e.status == STATUS_RESOLVED) {
            return;
        }
        require(e.status == STATUS_DISPUTED || e.status == STATUS_COOLING || e.status == STATUS_FROZEN, 293);

        if (freezePayouts) {
            events[eventId].status = STATUS_FROZEN;
            adminDecisionComments[eventId] = comment;
            emit AdminDecisionRecorded(eventId, comment);
            return;
        }

        require(e.creatorDeposit == 0 || returnDeposit || confiscateDeposit, 297);
        require(e.creatorPublicationDeposit > 0 || e.opponentPublicationDeposit > 0 || publicationFault == 0, 298);

        disputes[eventId].resolved = true;
        disputes[eventId].opened = true;

        if (refundAll) {
            events[eventId].status = STATUS_CANCELLED;
            events[eventId].refundMode = REFUND_ADMIN_FORCE;
        }

        if (payWinners) {
            require(winner >= 1 && winner <= e.outcomeCount, 295);
            require(privateOutcomePools[eventId][winner] > 0 || publicOutcomePools[eventId][winner] > 0, 296);
            events[eventId].winner = winner;
            // То же правило "рынок не сложился", что в resolveEvent и
            // confirmPrivateResult (31.07.2026): если все публичные ставки на
            // одном исходе — публичный пул возвращается целиком без комиссий,
            // чем бы ни закончился разбор. Проверка больше не ограничена
            // частными пари: обычное публичное событие с односторонним пулом
            // тоже может попасть админу на разбор (например, было заморожено
            // через freezePayouts до объявления результата).
            if (e.publicPool > 0
                && (publicOutcomePools[eventId][1] == 0 || publicOutcomePools[eventId][2] == 0)) {
                events[eventId].refundPublicPool = true;
            }
            events[eventId].status = STATUS_RESOLVED;
            events[eventId].payWinnersEnabled = true;
            _settlePublicFees(eventId);
        }

        if (returnDeposit) {
            _returnCreatorDeposit(eventId);
        }

        if (confiscateDeposit) {
            _confiscateCreatorDeposit(eventId);
        }

        if (e.creatorPublicationDeposit > 0 || e.opponentPublicationDeposit > 0) {
            _resolvePublicationDeposits(eventId, publicationFault);
        }

        if (!skipRatingPenalty && ratingPenalty > 0) {
            _applyRatingPenalty(e.creator, ratingPenalty);
        }
        if (emitWarning) {
            creatorStats[e.creator].warnings += 1;
        }
        if (tempBanDays > 0) {
            creatorStats[e.creator].tempBanUntil = uint32(block.timestamp) + tempBanDays * 1 days;
        }
        if (permanentBan) {
            creatorStats[e.creator].permanentBan = true;
        }
        if (tempBanDays > 0 || permanentBan) {
            marketBanReasons[e.creator] = comment;
            emit MarketBanChanged(
                e.creator,
                creatorStats[e.creator].tempBanUntil,
                creatorStats[e.creator].permanentBan,
                comment
            );
        }
        if ((payWinners || refundAll) && activeEventCount[e.creator] > 0) {
            activeEventCount[e.creator] -= 1;
        }

        if (payWinners) {
            creatorStats[e.creator].eventsResolved += 1;
        } else if (refundAll) {
            creatorStats[e.creator].eventsCancelled += 1;
        }

        adminDecisionComments[eventId] = comment;
        emit AdminDecisionRecorded(eventId, comment);
        emit AdminResolved(eventId, winner, refundAll, payWinners);
        _runAutoSettlement(eventId, _autoSettlementBatchSize());
    
        getTokens();

    }

    function claimWinnings(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 300);
        uint64[] betIds = eventUserBetIds[eventId][msg.sender];
        require(betIds.length > 0 && betIds.length <= _autoSettlementBatchSize(), 302);
        // Reserve this call's position budget for the claimant before synchronizing.
        _syncEventWithSettlementBudget(eventId, _autoSettlementBatchSize() - uint16(betIds.length));
        MarketEvent e = events[eventId];
        require(e.status == STATUS_RESOLVED || e.status == STATUS_CANCELLED, 301);
        uint32 token = _eventTokenOf(eventId);
        uint128 totalPayout = 0;
        PaymentTrace[] payments;
        for (uint32 i = 0; i < betIds.length; i++) {
            uint128 positionPayout = _claimOnePosition(eventId, betIds[i], msg.sender);
            if (positionPayout > 0) {
                totalPayout += positionPayout;
                events[eventId].totalPaid += positionPayout;
                _sendCurrency(msg.sender, token, positionPayout);
                payments.push(_positionPaymentTrace(eventId, betIds[i], msg.sender, positionPayout));
                emit WinningsClaimed(eventId, msg.sender, positionPayout);
            }
        }
        if (totalPayout == 0) {
            emit WinningsClaimed(eventId, msg.sender, 0);
            _refundIncomingFunds();
            return;
        }
        emit MarketPaymentsV1(eventId, token, payments);
        getTokens();
    }

    function continueAutoSettlement(uint64 eventId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (!events.exists(eventId)) {
            _rejectIncoming(4040);
            return;
        }
        AutoSettlementState beforeState = autoSettlementStates[eventId];
        uint64 total = uint64(eventBetIds[eventId].length);
        if (beforeState.completed || beforeState.nextBetIndex >= total) {
            _refundIncomingFunds();
            return;
        }

        MarketEvent e = events[eventId];
        if (e.status == STATUS_RESOLVED || e.status == STATUS_CANCELLED) {
            _runAutoSettlement(eventId, _autoSettlementBatchSize());
        } else {
            _syncEvent(eventId);
        }

        AutoSettlementState afterState = autoSettlementStates[eventId];
        if (afterState.nextBetIndex == beforeState.nextBetIndex) {
            _refundIncomingFunds();
            return;
        }
        getTokens();
    }

    function claimPosition(uint64 betId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(betPositions.exists(betId), 303);
        uint64 eventId = betPositions[betId].eventId;
        _syncEventWithSettlementBudget(eventId, _autoSettlementBatchSize() - 1);
        MarketEvent e = events[eventId];
        require(e.status == STATUS_RESOLVED || e.status == STATUS_CANCELLED, 304);
        uint128 payout = _claimOnePosition(eventId, betId, msg.sender);
        if (payout == 0) {
            emit WinningsClaimed(eventId, msg.sender, 0);
            _refundIncomingFunds();
            return;
        }
        events[eventId].totalPaid += payout;
        _sendCurrency(msg.sender, _eventTokenOf(eventId), payout);
        emit WinningsClaimed(eventId, msg.sender, payout);
        PaymentTrace[] payments;
        payments.push(_positionPaymentTrace(eventId, betId, msg.sender, payout));
        emit MarketPaymentsV1(eventId, _eventTokenOf(eventId), payments);
        getTokens();
    }

    function _claimOnePosition(uint64 eventId, uint64 betId, address claimant) private returns (uint128) {
        BetPosition bp = betPositions[betId];
        if (bp.eventId != eventId || bp.owner != claimant || bp.claimed || bp.amount == 0) {
            return 0;
        }

        MarketEvent e = events[eventId];
        (uint128 payout, bool finalizable) = _calculatePositionPayout(eventId, bp, e);
        if (!finalizable) {
            return 0;
        }

        betPositions[betId].claimed = true;
        if (bp.listed && listingExists[betId] && listings[betId].active) {
            listings[betId].active = false;
            betPositions[betId].listed = false;
            betPositions[betId].askPrice = 0;
            _removeActiveListing(betId);
        }
        return payout;
    }

    function _calculatePositionPayout(
        uint64 eventId,
        BetPosition bp,
        MarketEvent e
    ) private view returns (uint128 payout, bool finalizable) {
        if (bp.eventId != eventId || bp.claimed || bp.amount == 0) {
            return (0, false);
        }
        if (e.status == STATUS_CANCELLED) {
            // При просрочке публичного события залог делится пропорционально
            // ставкам других владельцев. Округление идёт вниз до нано-единицы.
            if (!e.isPrivate && e.refundMode == REFUND_CREATOR_TIMEOUT && bp.owner != e.creator) {
                uint128 rewardPool = _creatorTimeoutRewardOf(eventId);
                if (rewardPool > 0) {
                    uint128 eligiblePool = e.totalPool - publicOutcomePools[eventId][CREATOR_STAKE_TOTAL_INDEX];
                    uint128 bonus = uint128(uint256(bp.amount) * uint256(rewardPool) / uint256(eligiblePool));
                    return (bp.amount + bonus, true);
                }
            }
            return (bp.amount, true);
        }
        if (e.status != STATUS_RESOLVED || !e.payWinnersEnabled) {
            return (0, false);
        }
        if (bp.poolKind == 1 && bp.outcome == e.winner) {
            uint128 winningPool = privateOutcomePools[eventId][e.winner];
            if (winningPool > 0) {
                // Создатели тоже платят комиссию платформы со своего пула:
                // победитель получает приватный пул за вычетом 2% (та же формула,
                // что в _settlePublicFees — вычет и выплата совпадают до нано,
                // поэтому: комиссия + выплата == весь приватный пул).
                uint128 platformFee = uint128(uint256(e.privatePool) * uint256(eventConfigs[eventId].platformPercent) / 100);
                uint128 netPrivatePool = e.privatePool - platformFee;
                payout = uint128(uint256(bp.amount) * uint256(netPrivatePool) / uint256(winningPool));
            }
            return (payout, true);
        }
        if (bp.poolKind == 2 && e.refundPublicPool) {
            return (bp.amount, true);
        }
        if (bp.poolKind == 2 && bp.outcome == e.winner) {
            uint128 winningPool = publicOutcomePools[eventId][e.winner];
            if (winningPool > 0) {
                uint128 platformFee = uint128(uint256(e.publicPool) * uint256(eventConfigs[eventId].platformPercent) / 100);
                uint128 creatorFee = uint128(uint256(e.publicPool) * uint256(e.creatorFeePercent) / 100);
                uint128 netPool = e.publicPool - platformFee - creatorFee;
                payout = uint128(uint256(bp.amount) * uint256(netPool) / uint256(winningPool));
            }
            return (payout, true);
        }
        return (0, true);
    }

    function _runAutoSettlement(uint64 eventId, uint16 maxPositions) private {
        if (maxPositions > HARD_MAX_SETTLEMENT_BATCH_SIZE) {
            maxPositions = HARD_MAX_SETTLEMENT_BATCH_SIZE;
        }
        if (maxPositions == 0 || !events.exists(eventId)) {
            return;
        }
        MarketEvent e = events[eventId];
        if (e.status != STATUS_RESOLVED && e.status != STATUS_CANCELLED) {
            return;
        }
        if (e.status == STATUS_RESOLVED && !e.payWinnersEnabled) {
            return;
        }

        AutoSettlementState state = autoSettlementStates[eventId];
        uint64 total = uint64(eventBetIds[eventId].length);
        if (state.completed || state.nextBetIndex >= total) {
            if (!state.completed) {
                state.nextBetIndex = total;
                state.completed = true;
                state.updatedAt = uint32(block.timestamp);
                autoSettlementStates[eventId] = state;
                emit AutoSettlementProgress(
                    eventId,
                    state.nextBetIndex,
                    total,
                    state.paidPositions,
                    state.totalAutoPaid,
                    state.completed
                );
            }
            return;
        }

        uint32 token = _eventTokenOf(eventId);
        uint64 nextIndex = state.nextBetIndex;
        uint64 processed = 0;
        PaymentTrace[] payments;
        while (nextIndex < total && processed < uint64(maxPositions)) {
            uint64 betId = eventBetIds[eventId][uint32(nextIndex)];
            BetPosition bp = betPositions[betId];
            if (bp.eventId == eventId && !bp.claimed && bp.amount > 0) {
                uint128 payout = _claimOnePosition(eventId, betId, bp.owner);
                if (payout > 0) {
                    events[eventId].totalPaid += payout;
                    state.paidPositions += 1;
                    state.totalAutoPaid += payout;
                    _sendCurrency(bp.owner, token, payout);
                    payments.push(_positionPaymentTrace(eventId, betId, bp.owner, payout));
                }
            }
            nextIndex++;
            processed++;
        }

        if (payments.length > 0) { emit MarketPaymentsV1(eventId, token, payments); }
        state.nextBetIndex = nextIndex;
        state.completed = nextIndex >= total;
        state.updatedAt = uint32(block.timestamp);
        autoSettlementStates[eventId] = state;
        emit AutoSettlementProgress(
            eventId,
            state.nextBetIndex,
            total,
            state.paidPositions,
            state.totalAutoPaid,
            state.completed
        );
    }

    function _autoSettlementBatchSize() private view returns (uint16) {
        uint256 configured = config[CFG_AUTO_SETTLEMENT_BATCH_SIZE];
        // Preserve legacy storage, but never truncate or execute an unsafe batch.
        if (configured == 0 || configured > HARD_MAX_SETTLEMENT_BATCH_SIZE) {
            return HARD_MAX_SETTLEMENT_BATCH_SIZE;
        }
        return uint16(configured);
    }

    function listBetForSale(uint64 eventId, uint64 betId, uint128 price) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (!_consumeUserCooldown(msg.sender) || MARKET_PAUSED ||
            !SECONDARY_ENABLED || !events.exists(eventId) ||
            !betPositions.exists(betId)) {
            _rejectIncoming(320);
            return;
        }
        _syncEvent(eventId);
        if (events[eventId].status == STATUS_CANCELLED || events[eventId].status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        if (events[eventId].status != STATUS_OPEN ||
            uint32(block.timestamp) >= events[eventId].deadline) {
            _rejectIncoming(322);
            return;
        }
        BetPosition bp = betPositions[betId];
        if (bp.eventId != eventId || bp.owner != msg.sender || bp.claimed ||
            bp.poolKind != 2 || bp.listed || price == 0) {
            _rejectIncoming(325);
            return;
        }
        uint32 token = _eventTokenOf(eventId);
        if (_hasStrayCurrency(token)) {
            _rejectIncoming(326);
            return;
        }

        uint128 listingFee = eventConfigs[eventId].secondaryListingFee;
        uint128 sent = _incomingCurrency(token);
        if (sent < listingFee) {
            _rejectIncoming(328);
            return;
        }

        listings[betId] = Listing(betId, eventId, msg.sender, price, true, uint32(block.timestamp));
        listingExists[betId] = true;
        betPositions[betId].listed = true;
        betPositions[betId].askPrice = price;
        activeListingByIndex[activeListingCount] = betId;
        activeListingIndex[betId] = activeListingCount;
        activeListingCount += 1;
        if (listingFee > 0) {
            _sendPlatformRevenue(eventId, listingFee, token);
            _emitMarketPayment(eventId, token, revenueAddress, listingFee, PAYMENT_LISTING_FEE);
        }
        if (sent > listingFee) {
            _sendCurrency(msg.sender, token, sent - listingFee);
        }
        emit ListingCreated(betId, eventId, msg.sender, price);
        getTokens();
    }

    function editListing(uint64 eventId, uint64 betId, uint128 newPrice) external marketParticipation userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 329);
        require(listingExists[betId], 330);
        Listing l = listings[betId];
        require(l.active, 331);
        require(l.eventId == eventId, 332);
        require(l.seller == msg.sender, 333);
        require(newPrice > 0, 334);
        require(events[eventId].status == STATUS_OPEN && uint32(block.timestamp) < events[eventId].deadline, 335);
        listings[betId].price = newPrice;
        betPositions[betId].askPrice = newPrice;
        getTokens();
    }

    function cancelListing(uint64 eventId, uint64 betId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(listingExists[betId], 340);
        Listing l = listings[betId];
        require(l.active, 341);
        require(l.eventId == eventId, 342);
        require(l.seller == msg.sender, 343);
        listings[betId].active = false;
        betPositions[betId].listed = false;
        betPositions[betId].askPrice = 0;
        _removeActiveListing(betId);
        emit ListingCancelled(betId, eventId, msg.sender);
        getTokens();
    }

    function cleanupListing(uint64 betId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(listingExists[betId] && listings[betId].active, 344);
        uint64 eventId = listings[betId].eventId;
        _syncEvent(eventId);
        require(events[eventId].status != STATUS_OPEN || uint32(block.timestamp) >= events[eventId].deadline, 345);
        listings[betId].active = false;
        betPositions[betId].listed = false;
        betPositions[betId].askPrice = 0;
        _removeActiveListing(betId);
        emit ListingCancelled(betId, eventId, listings[betId].seller);
        getTokens();
    }

    function buyBet(uint64 eventId, uint64 betId) external {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        if (bytes(walletNamesByAddress[msg.sender]).length == 0 || !_consumeUserCooldown(msg.sender) ||
            MARKET_PAUSED || !SECONDARY_ENABLED ||
            !listingExists[betId] || !events.exists(eventId)) {
            _rejectIncoming(350);
            return;
        }
        _syncEvent(eventId);
        if (events[eventId].status == STATUS_CANCELLED || events[eventId].status == STATUS_RESOLVED) {
            _refundIncomingFunds();
            return;
        }
        if (events[eventId].status != STATUS_OPEN ||
            uint32(block.timestamp) >= events[eventId].deadline) {
            _rejectIncoming(352);
            return;
        }
        Listing l = listings[betId];
        MarketEvent e = events[eventId];
        if (!l.active || l.eventId != eventId || msg.sender == l.seller ||
            !betPositions.exists(betId) || betPositions[betId].owner != l.seller ||
            (!e.isPrivate && msg.sender == e.creator) ||
            (e.isPrivate && (msg.sender == e.creator || msg.sender == e.opponent))) {
            _rejectIncoming(353);
            return;
        }
        uint32 token = _eventTokenOf(eventId);
        if (_hasStrayCurrency(token)) {
            _rejectIncoming(354);
            return;
        }

        uint128 sent = _incomingCurrency(token);
        if (sent < l.price) {
            _rejectIncoming(355);
            return;
        }

        PaymentTrace[] payments;
        uint128 fee = uint128(uint256(l.price) * uint256(eventConfigs[eventId].secondarySalePercent) / 100);
        uint128 sellerAmount = l.price > fee ? l.price - fee : 0;

        if (fee > 0) {
            _sendPlatformRevenue(eventId, fee, token);
            payments.push(PaymentTrace(PAYMENT_SALE_FEE, 0, 0, revenueAddress, fee));
        }
        if (sellerAmount > 0) {
            _sendCurrency(l.seller, token, sellerAmount);
            payments.push(PaymentTrace(PAYMENT_SALE, 0, 0, l.seller, sellerAmount));
        }
        if (sent > l.price) {
            _sendCurrency(msg.sender, token, sent - l.price);
            payments.push(PaymentTrace(PAYMENT_PURCHASE_CHANGE, 0, 0, msg.sender, sent - l.price));
        }

        if (!e.isPrivate && l.seller == e.creator) {
            publicOutcomePools[eventId][CREATOR_STAKE_TOTAL_INDEX] -= betPositions[betId].amount;
        }
        betPositions[betId].owner = msg.sender;
        betPositions[betId].listed = false;
        betPositions[betId].askPrice = 0;
        listings[betId].active = false;
        if (ownedPositionCount[eventId][l.seller] > 0) {
            ownedPositionCount[eventId][l.seller] -= 1;
        }
        ownedPositionCount[eventId][msg.sender] += 1;
        eventUserBetIds[eventId][msg.sender].push(betId);
        userBetIds[msg.sender].push(betId);
        _removeActiveListing(betId);
        emit ListingBought(betId, eventId, l.seller, msg.sender, l.price);
        if (payments.length > 0) { emit MarketPaymentsV1(eventId, token, payments); }
        getTokens();
    }

    function _removeActiveListing(uint64 betId) private {
        // _syncEvent may already remove this listing through automatic payout.
        // Index 0 is valid: membership must be checked with exists(), not its value.
        if (activeListingCount == 0 || !activeListingIndex.exists(betId)) {
            return;
        }
        uint64 removedIndex = activeListingIndex[betId];
        require(removedIndex < activeListingCount && activeListingByIndex[removedIndex] == betId, 346);
        uint64 lastIndex = activeListingCount - 1;
        if (removedIndex != lastIndex) {
            uint64 movedBetId = activeListingByIndex[lastIndex];
            activeListingByIndex[removedIndex] = movedBetId;
            activeListingIndex[movedBetId] = removedIndex;
        }
        delete activeListingByIndex[lastIndex];
        delete activeListingIndex[betId];
        activeListingCount = lastIndex;
    }

    function _createBetPosition(
        uint64 eventId,
        address owner,
        uint8 outcome,
        uint128 amount,
        uint8 poolKind
    ) private {
        uint64 betId = nextBetId++;
        betPositions[betId] = BetPosition(
            betId,
            eventId,
            owner,
            outcome,
            poolKind,
            false,
            false,
            amount,
            0,
            uint32(block.timestamp)
        );
        eventBetIds[eventId].push(betId);
        eventUserBetIds[eventId][owner].push(betId);
        userBetIds[owner].push(betId);
        ownedPositionCount[eventId][owner] += 1;
        events[eventId].betCount += 1;
        emit BetPlaced(betId, eventId, owner, outcome, amount, poolKind);
    }

    function _openDispute(uint64 eventId, address openedBy, string comment) private {
        MarketEvent e = events[eventId];
        require(e.status == STATUS_COOLING || (e.isPrivate && e.pendingWinner != NO_OUTCOME), 360);
        events[eventId].status = STATUS_DISPUTED;
        events[eventId].disputeExpiresAt = uint32(block.timestamp) + eventConfigs[eventId].disputeWindow;
        disputes[eventId] = Dispute(true, false, openedBy, uint32(block.timestamp), events[eventId].disputeExpiresAt, comment);
        creatorStats[e.creator].eventsDisputed += 1;
        emit DisputeOpened(eventId, openedBy);
    }

    function _finishHonestResolution(uint64 eventId) private {
        MarketEvent e = events[eventId];
        _settlePublicFees(eventId);
        _returnEventDeposits(eventId);
        creatorStats[e.creator].eventsResolved += 1;
        _applyRatingBonus(e.creator, eventConfigs[eventId].ratingBonusHonest);
        if (activeEventCount[e.creator] > 0) {
            activeEventCount[e.creator] -= 1;
        }
    }

    function _returnEventDeposits(uint64 eventId) private {
        MarketEvent e = events[eventId];
        uint32 token = _eventTokenOf(eventId);
        PaymentTrace[] payments;
        if (e.creatorDeposit > 0) {
            events[eventId].creatorDeposit = 0;
            events[eventId].depositsReturned += e.creatorDeposit;
            _sendCurrency(e.creator, token, e.creatorDeposit);
            payments.push(PaymentTrace(PAYMENT_CREATOR_DEPOSIT, 0, 0, e.creator, e.creatorDeposit));
        }
        if (e.creatorPublicationDeposit > 0) {
            events[eventId].creatorPublicationDeposit = 0;
            events[eventId].depositsReturned += e.creatorPublicationDeposit;
            _sendCurrency(e.creator, token, e.creatorPublicationDeposit);
            payments.push(PaymentTrace(PAYMENT_PUBLICATION_DEPOSIT, 0, 0, e.creator, e.creatorPublicationDeposit));
        }
        if (e.opponentPublicationDeposit > 0) {
            events[eventId].opponentPublicationDeposit = 0;
            events[eventId].depositsReturned += e.opponentPublicationDeposit;
            _sendCurrency(e.opponent, token, e.opponentPublicationDeposit);
            payments.push(PaymentTrace(PAYMENT_PUBLICATION_DEPOSIT, 0, 0, e.opponent, e.opponentPublicationDeposit));
        }
        if (payments.length > 0) { emit MarketPaymentsV1(eventId, token, payments); }
    }

    function _returnCreatorDeposit(uint64 eventId) private {
        MarketEvent e = events[eventId];
        if (e.creatorDeposit == 0) {
            return;
        }
        events[eventId].creatorDeposit = 0;
        events[eventId].depositsReturned += e.creatorDeposit;
        _sendCurrency(e.creator, _eventTokenOf(eventId), e.creatorDeposit);
        _emitMarketPayment(eventId, _eventTokenOf(eventId), e.creator, e.creatorDeposit, PAYMENT_CREATOR_DEPOSIT);
    }

    function _confiscateCreatorDeposit(uint64 eventId) private {
        MarketEvent e = events[eventId];
        if (e.creatorDeposit == 0) {
            return;
        }
        events[eventId].creatorDeposit = 0;
        events[eventId].depositsConfiscated += e.creatorDeposit;
        _sendPlatformRevenue(eventId, e.creatorDeposit, _eventTokenOf(eventId));
        _emitMarketPayment(eventId, _eventTokenOf(eventId), revenueAddress, e.creatorDeposit, PAYMENT_CONFISCATED_DEPOSIT);
    }

    function _resolvePublicationDeposits(uint64 eventId, uint8 fault) private {
        MarketEvent e = events[eventId];
        uint32 token = _eventTokenOf(eventId);
        PaymentTrace[] payments;
        uint128 returnedAmount = 0;
        uint128 confiscatedAmount = 0;

        events[eventId].creatorPublicationDeposit = 0;
        events[eventId].opponentPublicationDeposit = 0;

        if (e.creatorPublicationDeposit > 0) {
            if ((fault & 1) != 0) {
                confiscatedAmount += e.creatorPublicationDeposit;
            } else {
                returnedAmount += e.creatorPublicationDeposit;
                _sendCurrency(e.creator, token, e.creatorPublicationDeposit);
                payments.push(PaymentTrace(PAYMENT_PUBLICATION_DEPOSIT, 0, 0, e.creator, e.creatorPublicationDeposit));
            }
        }
        if (e.opponentPublicationDeposit > 0) {
            if ((fault & 2) != 0) {
                confiscatedAmount += e.opponentPublicationDeposit;
            } else {
                returnedAmount += e.opponentPublicationDeposit;
                _sendCurrency(e.opponent, token, e.opponentPublicationDeposit);
                payments.push(PaymentTrace(PAYMENT_PUBLICATION_DEPOSIT, 0, 0, e.opponent, e.opponentPublicationDeposit));
            }
        }

        events[eventId].depositsReturned += returnedAmount;
        events[eventId].depositsConfiscated += confiscatedAmount;
        if (confiscatedAmount > 0) {
            _sendPlatformRevenue(eventId, confiscatedAmount, token);
            payments.push(PaymentTrace(PAYMENT_CONFISCATED_DEPOSIT, 0, 0, revenueAddress, confiscatedAmount));
        }
        emit PublicationDepositsResolved(eventId, fault, returnedAmount, confiscatedAmount);
        if (payments.length > 0) { emit MarketPaymentsV1(eventId, token, payments); }
    }

    function _settlePublicFees(uint64 eventId) private {
        MarketEvent e = events[eventId];
        if (e.feesSettled) {
            return;
        }
        events[eventId].feesSettled = true;
        uint8 platformPercent = eventConfigs[eventId].platformPercent;
        uint32 token = _eventTokenOf(eventId);
        PaymentTrace[] payments;

        // ── Публичный пул (ставки посторонних участников) ──────────────────────
        // Комиссию с него берём, только если пул есть и это не рефанд публичного
        // пула. (Раньше на рефанде функция вообще выходила в начале — теперь
        // ветка публичного пула просто пропускается, а приватная всё равно
        // проверяется отдельным условием ниже.)
        if (e.publicPool > 0 && !e.refundPublicPool) {
            uint128 platformFee = uint128(uint256(e.publicPool) * uint256(platformPercent) / 100);
            uint128 creatorFee = uint128(uint256(e.publicPool) * uint256(e.creatorFeePercent) / 100);
            if (platformFee > 0) {
                _sendPlatformRevenue(eventId, platformFee, token);
                payments.push(PaymentTrace(PAYMENT_PLATFORM_FEE, 0, 0, revenueAddress, platformFee));
            }
            if (creatorFee > 0) {
                events[eventId].creatorRevenuePaid += creatorFee;
                if (e.isPrivate && e.opponent != address(0)) {
                    // Опубликованное частное пари: комиссию создателя делим 50/50
                    // между обоими создателями. Остаток (1 нано при нечётной сумме)
                    // отдаём оппоненту, чтобы половина+остаток == вся комиссия
                    // и ни один нано не застрял в контракте.
                    uint128 half = creatorFee / 2;
                    _sendCurrency(e.creator, token, half);
                    if (half > 0) { payments.push(PaymentTrace(PAYMENT_CREATOR_FEE, 0, 0, e.creator, half)); }
                    _sendCurrency(e.opponent, token, creatorFee - half);
                    payments.push(PaymentTrace(PAYMENT_CREATOR_FEE, 0, 0, e.opponent, creatorFee - half));
                } else {
                    // Обычное публичное событие — один создатель.
                    _sendCurrency(e.creator, token, creatorFee);
                    payments.push(PaymentTrace(PAYMENT_CREATOR_FEE, 0, 0, e.creator, creatorFee));
                }
            }
        }

        // ── Пул создателей (их собственные ставки в частном паре) ──────────────
        // Создатели тоже участники, поэтому платят комиссию платформы со своего
        // пула. Берём только для частного пари, только если пул есть и это не
        // рефанд/отмена. Та же формула, что в _calculatePositionPayout (poolKind
        // == 1), чтобы вычет и выплата победителю совпадали до нано.
        if (e.isPrivate && e.privatePool > 0 && e.refundMode == REFUND_NONE) {
            uint128 privPlatformFee = uint128(uint256(e.privatePool) * uint256(platformPercent) / 100);
            if (privPlatformFee > 0) {
                _sendPlatformRevenue(eventId, privPlatformFee, token);
                payments.push(PaymentTrace(PAYMENT_PLATFORM_FEE, 0, 0, revenueAddress, privPlatformFee));
            }
        }
        if (payments.length > 0) { emit MarketPaymentsV1(eventId, token, payments); }
    }

    function _applyRatingBonus(address user, uint32 delta) private {
        if (!creatorStats.exists(user)) {
            return;
        }
        uint32 current = creatorStats[user].reputation;
        uint32 nextValue = current + delta;
        creatorStats[user].reputation = nextValue > 1000 ? 1000 : nextValue;
    }

    function _applyRatingPenalty(address user, uint32 delta) private {
        if (!creatorStats.exists(user)) {
            return;
        }
        uint32 current = creatorStats[user].reputation;
        creatorStats[user].reputation = current > delta ? current - delta : 0;
    }

    function _syncEvent(uint64 eventId) private {
        _syncEventWithSettlementBudget(eventId, _autoSettlementBatchSize());
    }

    function _syncEventWithSettlementBudget(uint64 eventId, uint16 maxPositions) private {
        if (!events.exists(eventId)) {
            return;
        }
        MarketEvent e = events[eventId];
        if (e.status == STATUS_RESOLVED || e.status == STATUS_CANCELLED || e.status == STATUS_FROZEN) {
            if (e.status != STATUS_FROZEN) {
                _runAutoSettlement(eventId, maxPositions);
            }
            return;
        }

        if (e.status == STATUS_WAIT_OPPONENT && uint32(block.timestamp) > _bettingDeadlineOf(eventId)) {
            _cancelExpiredInvitationWithSettlementBudget(eventId, maxPositions);
            return;
        }

        if (e.status == STATUS_OPEN && uint32(block.timestamp) > e.resolveBy) {
            _handleResolveTimeout(eventId, maxPositions);
            return;
        }

        if (e.status == STATUS_DISPUTED && e.disputeExpiresAt > 0 && uint32(block.timestamp) > e.disputeExpiresAt) {
            events[eventId].status = STATUS_CANCELLED;
            events[eventId].refundMode = REFUND_ADMIN_TIMEOUT;
            _returnEventDeposits(eventId);
            disputes[eventId].resolved = true;
            creatorStats[e.creator].eventsCancelled += 1;
            if (activeEventCount[e.creator] > 0) {
                activeEventCount[e.creator] -= 1;
            }
            emit EventCancelled(eventId, REFUND_ADMIN_TIMEOUT);
            _runAutoSettlement(eventId, maxPositions);
            return;
        }

        if (e.status == STATUS_COOLING && e.coolingEnd > 0 && uint32(block.timestamp) >= e.coolingEnd) {
            events[eventId].status = STATUS_RESOLVED;
            events[eventId].payWinnersEnabled = true;
            _finishHonestResolution(eventId);
            emit EventResolved(eventId, e.winner, true);
            _runAutoSettlement(eventId, maxPositions);
            return;
        }
    }

    function _cancelExpiredInvitation(uint64 eventId) private {
        _cancelExpiredInvitationWithSettlementBudget(eventId, _autoSettlementBatchSize());
    }

    function _cancelExpiredInvitationWithSettlementBudget(uint64 eventId, uint16 maxPositions) private {
        MarketEvent e = events[eventId];
        events[eventId].status = STATUS_CANCELLED;
        events[eventId].refundMode = REFUND_INVITE_REJECT;
        creatorStats[e.creator].eventsCancelled += 1;
        if (activeEventCount[e.creator] > 0) {
            activeEventCount[e.creator] -= 1;
        }
        _returnEventDeposits(eventId);
        emit EventCancelled(eventId, REFUND_INVITE_REJECT);
        _runAutoSettlement(eventId, maxPositions);
    }

    function _applyCreatorTimeoutWithSettlementBudget(uint64 eventId, uint16 maxPositions) private {
        MarketEvent e = events[eventId];
        events[eventId].status = STATUS_CANCELLED;
        events[eventId].refundMode = REFUND_CREATOR_TIMEOUT;
        creatorStats[e.creator].eventsTimedOut += 1;
        if (activeEventCount[e.creator] > 0) {
            activeEventCount[e.creator] -= 1;
        }

        if (e.totalPool > 0 && (e.isPrivate || e.totalPool > publicOutcomePools[eventId][CREATOR_STAKE_TOTAL_INDEX])) {
            // У других участников есть ставки, поэтому применяется штраф.
            _applyRatingPenalty(e.creator, eventConfigs[eventId].ratingPenaltyTimeout);
            uint128 rewardPool = !e.isPrivate ? e.creatorDeposit : 0;
            if (rewardPool > 0) {
                _setCreatorTimeoutReward(eventId, rewardPool);
            }
            // 10.11.2026: в частном пари залог создателя (его половина залога публикации)
            // при просрочке уходит сопернику — единственному, кого подвели, — а не платформе.
            // В публичном событии creatorPublicationDeposit всегда 0.
            uint128 toOpponent = e.isPrivate ? e.creatorDeposit + e.creatorPublicationDeposit : 0;
            uint128 confiscated = e.isPrivate ? 0 : e.creatorPublicationDeposit;
            events[eventId].creatorDeposit = 0;
            events[eventId].creatorPublicationDeposit = 0;
            if (toOpponent > 0 && e.opponent != address(0)) {
                events[eventId].depositsReturned += toOpponent;
                _sendCurrency(e.opponent, _eventTokenOf(eventId), toOpponent);
                _emitMarketPayment(eventId, _eventTokenOf(eventId), e.opponent, toOpponent, PAYMENT_PUBLICATION_DEPOSIT);
            } else {
                confiscated += toOpponent;
            }
            if (confiscated > 0) {
                events[eventId].depositsConfiscated += confiscated;
                _sendPlatformRevenue(eventId, confiscated, _eventTokenOf(eventId));
                _emitMarketPayment(eventId, _eventTokenOf(eventId), revenueAddress, confiscated, PAYMENT_CONFISCATED_DEPOSIT);
            }
            if (e.opponentPublicationDeposit > 0) {
                events[eventId].opponentPublicationDeposit = 0;
                events[eventId].depositsReturned += e.opponentPublicationDeposit;
                _sendCurrency(e.opponent, _eventTokenOf(eventId), e.opponentPublicationDeposit);
                _emitMarketPayment(eventId, _eventTokenOf(eventId), e.opponent, e.opponentPublicationDeposit, PAYMENT_PUBLICATION_DEPOSIT);
            }
        } else {
            // В публичном событии без других участников залог возвращается.
            _returnEventDeposits(eventId);
        }
        emit EventCancelled(eventId, REFUND_CREATOR_TIMEOUT);
        _runAutoSettlement(eventId, maxPositions);
    }

    function syncEvent(uint64 eventId) external userCooldown {
        tvm.accept(); // Заплатка B (PM5_GAS_TEST_LOG.md) — контракт платит газ сам
        require(events.exists(eventId), 401);
        _syncEvent(eventId);
        getTokens();
    }

    function _sendNackl(address dest, uint128 amount) private {
        _sendCurrency(dest, NACKL_ID, amount);
    }

    function _sendShell(address dest, uint128 amount) private {
        _sendCurrency(dest, SHELL_ID, amount);
    }

    function _emitMarketPayment(uint64 eventId, uint32 tokenId, address recipient, uint128 amount, uint8 kind) private pure {
        if (amount == 0) { return; }
        PaymentTrace[] payments;
        payments.push(PaymentTrace(kind, 0, 0, recipient, amount));
        emit MarketPaymentsV1(eventId, tokenId, payments);
    }

    function _positionPaymentTrace(uint64 eventId, uint64 betId, address recipient, uint128 amount) private view returns (PaymentTrace) {
        MarketEvent e = events[eventId];
        BetPosition bp = betPositions[betId];
        uint8 kind = e.status == STATUS_CANCELLED ? PAYMENT_STAKE_REFUND :
            (bp.poolKind != 1 && e.refundPublicPool ? PAYMENT_PUBLIC_REFUND : PAYMENT_WIN);
        return PaymentTrace(kind, e.status == STATUS_CANCELLED ? e.refundMode : 0, betId, recipient, amount);
    }

    function _sendCurrency(address dest, uint32 tokenId, uint128 amount) private {
        if (amount == 0) {
            return;
        }
        mapping(uint32 => varuint32) cc;
        cc[tokenId] = varuint32(amount);
        dest.transfer(0, false, 1, TvmCell(), cc);
    }

    // 31.07.2026: параметр tokenId (добавлен на Шаге 2, задействован на Шаге
    // 3) — все вызовы теперь передают _eventTokenOf(eventId) вместо жёсткого
    // NACKL_ID, комиссия платформы уходит в том же токене, что и событие.
    function _sendPlatformRevenue(uint64 eventId, uint128 amount, uint32 tokenId) private {
        if (amount == 0) {
            return;
        }
        events[eventId].platformRevenuePaid += amount;
        _sendCurrency(revenueAddress, tokenId, amount);
    }

    // 31.07.2026: раньше здесь читались и возвращались только NACKL и SHELL —
    // USDC вообще не проверялся. Живым тестом на mainnet (0.1 USDC на
    // отклонённую ставку) подтверждено: токен оставался на балансе контракта
    // навсегда, отправителю не возвращался. Теперь возвращаются все три
    // известных токена сети (см. MULTITOKEN_MAP.md §0).
    function _refundIncomingFunds() private {
        uint128 nacklAmount = _incomingCurrency(NACKL_ID);
        uint128 shellAmount = _incomingCurrency(SHELL_ID);
        uint128 usdcAmount  = _incomingCurrency(USDC_ID);
        if (nacklAmount > 0) {
            _sendNackl(msg.sender, nacklAmount);
        }
        if (shellAmount > 0) {
            _sendShell(msg.sender, shellAmount);
        }
        if (usdcAmount > 0) {
            _sendCurrency(msg.sender, USDC_ID, usdcAmount);
        }
    }

    function _rejectIncoming(uint16 reason) private {
        _refundIncomingFunds();
        emit OperationRejected(msg.sender, reason);
    }

    function _consumeUserCooldown(address user) private returns (bool) {
        // Only new participation calls this helper. Rejected funded actions
        // refund their incoming currencies through _rejectIncoming.
        if (_isUserBlocked(user)) {
            return false;
        }
        if (TX_COOLDOWN_SECONDS > 0 && lastUserActionAt.exists(user) &&
            uint32(block.timestamp) < lastUserActionAt[user] + TX_COOLDOWN_SECONDS) {
            return false;
        }
        lastUserActionAt[user] = uint32(block.timestamp);
        return true;
    }

    function _userHasAnyPosition(uint64 eventId, address user) private view returns (bool) {
        return ownedPositionCount[eventId][user] > 0;
    }

    function getEventMeta(uint64 eventId) external view returns (
        address creator,
        address opponent,
        uint32 createdAt,
        uint32 deadline,
        uint8 status,
        uint8 outcomeCount,
        uint8 winner,
        bool isPrivate,
        bool inviteAccepted,
        bool isPublished,
        uint128 totalPool,
        uint128 privatePool,
        uint128 publicPool,
        uint128 creatorDeposit,
        uint8 creatorFeePercent
    ) {
        MarketEvent e = events[eventId];
        return (
            e.creator,
            e.opponent,
            e.createdAt,
            e.deadline,
            e.status,
            e.outcomeCount,
            e.winner,
            e.isPrivate,
            e.inviteAccepted,
            e.isPublished,
            e.totalPool,
            e.privatePool,
            e.publicPool,
            e.creatorDeposit,
            e.creatorFeePercent
        );
    }

    // 31.07.2026, Шаг 3 мультитокена: отдельный геттер вместо расширения
    // getEventMeta — не трогаем позиционный вывод уже используемого геттера.
    function getEventToken(uint64 eventId) external view returns (uint32) {
        return _eventTokenOf(eventId);
    }

    function getEventText(uint64 eventId) external view returns (
        string title,
        string category,
        string sources,
        string conditions
    ) {
        MarketEvent e = events[eventId];
        return (e.title, e.category, e.sources, e.conditions);
    }

    function getEventAccounting(uint64 eventId) external view returns (
        uint128 totalPool,
        uint128 privatePool,
        uint128 publicPool,
        uint128 totalPaid,
        uint128 platformRevenuePaid,
        uint128 creatorRevenuePaid,
        uint128 depositsHeld,
        uint128 depositsReturned,
        uint128 depositsConfiscated
    ) {
        MarketEvent e = events[eventId];
        uint128 held = e.creatorDeposit + e.creatorPublicationDeposit + e.opponentPublicationDeposit;
        return (
            e.totalPool,
            e.privatePool,
            e.publicPool,
            e.totalPaid,
            e.platformRevenuePaid,
            e.creatorRevenuePaid,
            held,
            e.depositsReturned,
            e.depositsConfiscated
        );
    }

    function getOutcomeName(uint64 eventId, uint8 outcomeIndex) external view returns (string) {
        return outcomeNames[eventId][outcomeIndex];
    }

    function getOutcomePools(uint64 eventId, uint8 outcomeIndex) external view returns (
        uint128 privatePool,
        uint128 publicPool,
        uint64 privateBets,
        uint64 publicBets
    ) {
        // For index 0, publicPool is the creator's current stake and publicBets
        // is the capability flag. Older code returns zeroes for this index.
        if (outcomeIndex == CREATOR_STAKE_TOTAL_INDEX && events.exists(eventId) && !events[eventId].isPrivate) {
            return (0, publicOutcomePools[eventId][CREATOR_STAKE_TOTAL_INDEX], 0, 1);
        }
        return (
            privateOutcomePools[eventId][outcomeIndex],
            publicOutcomePools[eventId][outcomeIndex],
            privateOutcomeBetCount[eventId][outcomeIndex],
            publicOutcomeBetCount[eventId][outcomeIndex]
        );
    }

    function getEventTiming(uint64 eventId) external view returns (
        uint32 resolveBy,
        uint32 coolingEnd,
        uint32 disputeExpiresAt,
        uint64 configSnapshotVersion
    ) {
        MarketEvent e = events[eventId];
        return (e.resolveBy, e.coolingEnd, e.disputeExpiresAt, e.createdConfigVersion);
    }

    // Совместимый расширенный геттер. Старый getEventTiming не меняем, чтобы
    // ранее выпущенные APK продолжали декодировать его прежний формат.
    function getEventTimingV2(uint64 eventId) external view returns (
        uint32 bettingDeadline,
        uint32 eventDeadline,
        uint32 resolveBy,
        uint32 coolingEnd,
        uint32 disputeExpiresAt,
        uint64 configSnapshotVersion
    ) {
        MarketEvent e = events[eventId];
        return (
            _bettingDeadlineOf(eventId),
            e.deadline,
            e.resolveBy,
            e.coolingEnd,
            e.disputeExpiresAt,
            e.createdConfigVersion
        );
    }

    /// Сколько залога создателя добавлено к возвратам при его тайм-ауте.
    /// Для обычного возврата, частного пари и старых событий без такой записи
    /// возвращает ноль.
    function getCreatorTimeoutReward(uint64 eventId) external view returns (uint128 rewardPool) {
        if (!events.exists(eventId)) {
            return 0;
        }
        return _creatorTimeoutRewardOf(eventId);
    }

    function getPrivateBetMeta(uint64 eventId) external view returns (
        uint8 creatorOutcome,
        uint8 opponentOutcome,
        uint8 pendingWinner,
        address resultProposer,
        bool creatorPublicationApproved,
        bool opponentPublicationApproved,
        uint128 requiredPublicDeposit,
        uint128 creatorPublicationDeposit,
        uint128 opponentPublicationDeposit
    ) {
        MarketEvent e = events[eventId];
        return (
            e.creatorOutcome,
            e.opponentOutcome,
            e.pendingWinner,
            e.privateResultProposer,
            e.creatorPublicationApproved,
            e.opponentPublicationApproved,
            e.requiredPublicDeposit,
            e.creatorPublicationDeposit,
            e.opponentPublicationDeposit
        );
    }

    function getAutoSettlementState(uint64 eventId) external view returns (
        uint64 nextBetIndex,
        uint64 totalBetCount,
        uint64 paidPositions,
        uint128 totalAutoPaid,
        bool completed,
        uint32 updatedAt
    ) {
        AutoSettlementState st = autoSettlementStates[eventId];
        return (
            st.nextBetIndex,
            uint64(eventBetIds[eventId].length),
            st.paidPositions,
            st.totalAutoPaid,
            st.completed,
            st.updatedAt
        );
    }

    function getUserClaimableAmount(uint64 eventId, address user) external view returns (uint128) {
        if (!events.exists(eventId)) {
            return 0;
        }
        MarketEvent e = events[eventId];
        if ((e.status != STATUS_RESOLVED || !e.payWinnersEnabled) && e.status != STATUS_CANCELLED) {
            return 0;
        }
        uint64[] betIds = eventUserBetIds[eventId][user];
        uint128 totalClaimable = 0;
        for (uint32 i = 0; i < betIds.length; i++) {
            BetPosition bp = betPositions[betIds[i]];
            (uint128 payout, bool finalizable) = _calculatePositionPayout(eventId, bp, e);
            if (finalizable && payout > 0) {
                totalClaimable += payout;
            }
        }
        return totalClaimable;
    }

    function getPosition(uint64 betId) external view returns (
        uint64 eventId,
        address owner,
        uint8 outcome,
        uint8 poolKind,
        bool claimed,
        bool listed,
        uint128 amount,
        uint128 askPrice
    ) {
        BetPosition bp = betPositions[betId];
        return (bp.eventId, bp.owner, bp.outcome, bp.poolKind, bp.claimed, bp.listed, bp.amount, bp.askPrice);
    }

    function getCreatorStats(address creator) external view returns (
        uint32 eventsTotal,
        uint32 eventsResolved,
        uint32 eventsCancelled,
        uint32 eventsTimedOut,
        uint32 eventsDisputed,
        uint32 warnings,
        uint32 reputation,
        uint32 tempBanUntil,
        bool permanentBan
    ) {
        if (!creatorStats.exists(creator)) {
            return (0, 0, 0, 0, 0, 0, uint32(config[CFG_RATING_DEFAULT]), 0, false);
        }
        CreatorStats s = creatorStats[creator];
        return (
            s.eventsTotal,
            s.eventsResolved,
            s.eventsCancelled,
            s.eventsTimedOut,
            s.eventsDisputed,
            s.warnings,
            s.reputation,
            s.tempBanUntil,
            s.permanentBan
        );
    }

    function getDispute(uint64 eventId) external view returns (
        bool opened,
        bool resolved,
        address openedBy,
        uint32 openedAt,
        uint32 expiresAt,
        string comment
    ) {
        Dispute d = disputes[eventId];
        return (d.opened, d.resolved, d.openedBy, d.openedAt, d.expiresAt, d.comment);
    }

    function getInvitationCount(address user) external view returns (uint64) {
        return uint64(invitationIds[user].length);
    }

    function getInvitationAt(address user, uint32 index) external view returns (uint64) {
        return invitationIds[user][index];
    }

    function getCreatedEventCount(address user) external view returns (uint64) {
        return uint64(createdEventIds[user].length);
    }

    function getCreatedEventAt(address user, uint32 index) external view returns (uint64) {
        return createdEventIds[user][index];
    }

    function getEventBetCount(uint64 eventId) external view returns (uint64) {
        return uint64(eventBetIds[eventId].length);
    }

    function getEventBetIdAt(uint64 eventId, uint32 index) external view returns (uint64) {
        return eventBetIds[eventId][index];
    }

    function getUserEventBetCount(uint64 eventId, address user) external view returns (uint64) {
        return uint64(eventUserBetIds[eventId][user].length);
    }

    function getUserEventBetIdAt(uint64 eventId, address user, uint32 index) external view returns (uint64) {
        return eventUserBetIds[eventId][user][index];
    }

    function getUserBetCount(address user) external view returns (uint64) {
        return uint64(userBetIds[user].length);
    }

    function getUserBetIdAt(address user, uint32 index) external view returns (uint64) {
        return userBetIds[user][index];
    }

    // Keep historical index order, including repeated IDs after repurchase.
    // Ownership comes from the current position, not from the historical user.
    function getUserPositionsPage(address user, uint64 offset, uint8 limit) external view returns (HistoryPosition[]) {
        require(limit > 0 && limit <= 100, 415);
        uint64[] history = userBetIds[user];
        uint64 total = uint64(history.length);
        if (offset >= total) {
            return new HistoryPosition[](0);
        }
        uint64 count = math.min(uint64(limit), total - offset);
        HistoryPosition[] page = new HistoryPosition[](count);
        for (uint64 i = 0; i < count; i++) {
            uint64 betId = history[offset + i];
            BetPosition bp = betPositions[betId];
            require(betId > 0 && bp.betId == betId, 416);
            page[i] = HistoryPosition(betId, bp.eventId, bp.owner, bp.outcome, bp.amount);
        }
        return page;
    }

    function getListing(uint64 betId) external view returns (
        uint64 eventId,
        address seller,
        uint128 price,
        bool active,
        uint32 createdAt
    ) {
        Listing l = listings[betId];
        return (l.eventId, l.seller, l.price, l.active, l.createdAt);
    }

    function getActiveListingCount() external view returns (uint64) {
        return activeListingCount;
    }

    function getActiveListingIdAt(uint32 index) external view returns (uint64) {
        require(uint64(index) < activeListingCount, 400);
        return activeListingByIndex[uint64(index)];
    }

    function getTotalEvents() external view returns (uint64) {
        return nextEventId > 0 ? nextEventId - 1 : 0;
    }

    function getEventIdsPage(uint64 offset, uint8 limit) external view returns (uint64[]) {
        require(limit > 0 && limit <= 100, 410);
        uint64 total = nextEventId > 0 ? nextEventId - 1 : 0;
        if (offset >= total) {
            return new uint64[](0);
        }
        uint64 count = uint64(limit);
        if (offset + count > total) {
            count = total - offset;
        }
        uint64[] ids = new uint64[](count);
        for (uint64 i = 0; i < count; i++) {
            ids[i] = offset + i + 1;
        }
        return ids;
    }

    function getCreatedEventIdsPage(address user, uint64 offset, uint8 limit) external view returns (uint64[]) {
        require(limit > 0 && limit <= 100, 411);
        uint64 total = uint64(createdEventIds[user].length);
        if (offset >= total) {
            return new uint64[](0);
        }
        uint64 count = uint64(limit);
        if (offset + count > total) {
            count = total - offset;
        }
        uint64[] ids = new uint64[](count);
        for (uint64 i = 0; i < count; i++) {
            ids[i] = createdEventIds[user][uint32(offset + i)];
        }
        return ids;
    }

    function getInvitationIdsPage(address user, uint64 offset, uint8 limit) external view returns (uint64[]) {
        require(limit > 0 && limit <= 100, 412);
        uint64 total = uint64(invitationIds[user].length);
        if (offset >= total) {
            return new uint64[](0);
        }
        uint64 count = uint64(limit);
        if (offset + count > total) {
            count = total - offset;
        }
        uint64[] ids = new uint64[](count);
        for (uint64 i = 0; i < count; i++) {
            ids[i] = invitationIds[user][uint32(offset + i)];
        }
        return ids;
    }

    function getActiveListingIdsPage(uint64 offset, uint8 limit) external view returns (uint64[]) {
        require(limit > 0 && limit <= 100, 413);
        if (offset >= activeListingCount) {
            return new uint64[](0);
        }
        uint64 count = uint64(limit);
        if (offset + count > activeListingCount) {
            count = activeListingCount - offset;
        }
        uint64[] ids = new uint64[](count);
        for (uint64 i = 0; i < count; i++) {
            ids[i] = activeListingByIndex[offset + i];
        }
        return ids;
    }
}
