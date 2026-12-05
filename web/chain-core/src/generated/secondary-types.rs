#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum Outcome {
    Pending,
    AdminDecisionApplied { event_id:u64, refund_all:bool, pay_winners:bool, freeze_payouts:bool, winner:u8 },
    AdminDecisionSuperseded { event_id:u64, cancelled:bool, winner:u8 },
    AdminDecisionUnchanged { event_id:u64 },
    Created { event_id: u64 },
    Rejected,
    BetPlaced { bet_id: u64 },
    InvitationAccepted { bet_id: u64 },
    Refunded,
    DisputeOpened { event_id: u64 },
    PositionBought { bet_id: u64 },
    PayoutReceived { event_id: u64, amount: String },
    PayoutEmpty { event_id: u64 },
    SettlementAdvanced { event_id: u64, next_index: u64, total: u64 },
    SettlementUnchanged { event_id: u64 },
    EventFinalized { event_id: u64, cancelled: bool },
    FinalizationUnchanged { event_id: u64 },
    TimeoutApplied { event_id: u64, refund_mode: u8 },
    TimeoutUnchanged { event_id: u64 },
    ResultAnnounced { event_id: u64, winner: u8, cooling_end: u32 },
    ResolutionCancelled { event_id: u64, refund_mode: u8 },
    ResolutionUnchanged { event_id: u64 },
    CancellationApplied { event_id: u64, refund_mode: u8 },
    CancellationUnchanged { event_id: u64 },
    // Current immutable event state, not a receipt of a particular refund.
    CancellationObserved { event_id: u64, refund_mode: u8 },
    PrivateResultProposed { event_id: u64, winner: u8 },
    PrivateResultCooling { event_id: u64, winner: u8, cooling_end: u32 },
    PrivateResultResolved { event_id: u64, winner: u8 },
    PrivateResultCancelled { event_id: u64, refund_mode: u8 },
    PrivateResultUnchanged { event_id: u64 },
    InvitationDeclined { event_id: u64 },
    ListingChanged { event_id:u64, bet_id:u64, action:ListingAction, price:String },
    ListingRefunded { event_id:u64, bet_id:u64, amount:String },
    ListingUnchanged { event_id:u64, bet_id:u64 },
    PublicationApproved { event_id: u64, published: bool },
    PublicationRefunded { event_id: u64, amount: String },
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PurchaseRequest {
    pub event_id: u64,
    pub bet_id: u64,
    pub seller: String,
    pub price: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sale_percent: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fee_recipient: Option<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ListingRequest {
    pub event_id:u64, pub bet_id:u64, pub action:ListingAction, pub price:String,
    pub fee:String, pub fee_recipient:String,
}
