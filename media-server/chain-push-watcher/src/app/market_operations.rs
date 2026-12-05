//! Durable market operation receipts. No passwords, keys, titles or signed payloads.
use serde::{Deserialize, Serialize};
use std::{fs, path::PathBuf, sync::Mutex};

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
pub struct BetRequest {
    pub event_id: u64,
    pub outcome_index: u8,
    pub amount: String,
    #[serde(default)]
    pub invitation: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DisputeRequest {
    pub event_id: u64,
    pub private_result: bool,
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
pub struct ClaimRequest {
    pub event_id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bet_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_amount: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SettlementRequest { pub event_id: u64, pub start_index: u64, pub total: u64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FinalizationRequest { pub event_id: u64, pub winner: u8 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct TimeoutRequest { pub event_id: u64, pub refund_mode: u8 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ResolutionRequest { pub event_id: u64, pub winner: u8 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CancellationRequest { pub event_id: u64, pub refund_mode: u8 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PrivateResultRequest { pub event_id: u64, pub winner: u8, pub confirm: bool }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InvitationRejectionRequest { pub event_id: u64 }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationRequest { pub event_id: u64, pub amount: String }

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all="snake_case")]
pub enum ListingAction { Create, Edit, Cancel }

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ListingRequest {
    pub event_id:u64, pub bet_id:u64, pub action:ListingAction, pub price:String,
    pub fee:String, pub fee_recipient:String,
}

/// Only identifiers and hashes: no key, comment or reusable signed message.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AdminRequest {
    pub event_id:u64, pub refund_all:bool, pub pay_winners:bool,
    pub freeze_payouts:bool, pub winner:u8, pub reviewed_status:u8,
    pub body_hash:String, pub comment_hash:String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MarketOperation {
    pub message_id: String,
    pub wallet: String,
    pub private: bool,
    pub deadline: u32,
    pub bet_token: u32,
    pub expires_at: u32,
    pub created_at: u64,
    pub outcome: Outcome,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bet: Option<BetRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dispute: Option<DisputeRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub purchase: Option<PurchaseRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claim: Option<ClaimRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub settlement: Option<SettlementRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finalization: Option<FinalizationRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timeout: Option<TimeoutRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resolution: Option<ResolutionRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cancellation: Option<CancellationRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private_result: Option<PrivateResultRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub invitation_rejection: Option<InvitationRejectionRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub publication: Option<PublicationRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub listing: Option<ListingRequest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub admin: Option<AdminRequest>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Journal {
    #[serde(default)]
    exchange_entries: Vec<super::exchange_user::Operation>,
    #[serde(default)]
    exchange_unidentified: Vec<String>,
    #[serde(default)]
    exchange_admin_entries: Vec<super::ExchangeAdminOperation>,
    #[serde(default)]
    exchange_admin_unidentified: bool,
    version: u32,
    entries: Vec<MarketOperation>,
    #[serde(default)]
    config_entries: Vec<super::admin_config::ConfigOperation>,
    #[serde(default)]
    config_legacy: Option<super::admin_config::LegacyConfigRecord>,
    #[serde(default)]
    withdraw_entries: Vec<super::admin_withdraw::WithdrawOperation>,
    #[serde(default)]
    withdraw_unidentified: bool,
    #[serde(default)]
    ban_entries: Vec<super::admin_ban::BanOperation>,
    #[serde(default)]
    ban_unidentified: bool,
    #[serde(default)]
    transfer_entries: Vec<crate::blockchain::wallet_transfer::TransferOperation>,
    #[serde(default)]
    upgrade_entries: Vec<crate::blockchain::wallet_upgrade::Operation>,
}

#[derive(Default)]
pub struct MarketJournal {
    path: Mutex<Option<PathBuf>>,
    transfer_inflight: Mutex<std::collections::HashSet<String>>,
    // Read-only recovery cursor; durable operations stay in the unchanged journal.
    transfer_recovery: tokio::sync::Mutex<Option<(String,String)>>,
}

// Covers preparation too: a delayed IPC call cannot send after a second payment.
// The on-disk signed operation remains the source of truth after process restart.
pub struct TransferGuard<'a>{journal:&'a MarketJournal,wallet:String}
impl Drop for TransferGuard<'_>{fn drop(&mut self){if let Ok(mut busy)=self.journal.transfer_inflight.lock(){busy.remove(&self.wallet);}}}

fn valid_hash(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
fn valid_wallet(s: &str) -> bool {
    s.strip_prefix("0:").is_some_and(valid_hash)
}

fn valid_operation(entry: &MarketOperation) -> bool {
    if let Some(r)=&entry.admin {
        let valid=match &entry.outcome {
            Outcome::Pending|Outcome::Rejected=>true,
            Outcome::AdminDecisionApplied{event_id,refund_all,pay_winners,freeze_payouts,winner}=>
                *event_id==r.event_id && *refund_all==r.refund_all && *pay_winners==r.pay_winners && *freeze_payouts==r.freeze_payouts && *winner==r.winner,
            Outcome::AdminDecisionSuperseded{event_id,cancelled,winner}=>*event_id==r.event_id &&
                if *cancelled {r.reviewed_status==4 && *winner==0}else{r.reviewed_status==3 && (1..=2).contains(winner)},
            Outcome::AdminDecisionUnchanged{event_id}=>*event_id==r.event_id,
            _=>false,
        };
        return r.event_id>0 && valid && entry.wallet==crate::blockchain::PM_ADDRESS && !entry.private && entry.deadline==0
            && [r.refund_all,r.pay_winners,r.freeze_payouts].iter().filter(|v|**v).count()==1
            && (!r.pay_winners || (1..=2).contains(&r.winner)) && matches!(r.reviewed_status,3|4|7)
            && valid_hash(&r.body_hash) && valid_hash(&r.comment_hash)
            && entry.bet.is_none() && entry.dispute.is_none() && entry.purchase.is_none() && entry.claim.is_none()
            && entry.settlement.is_none() && entry.finalization.is_none() && entry.timeout.is_none() && entry.resolution.is_none()
            && entry.cancellation.is_none() && entry.private_result.is_none() && entry.invitation_rejection.is_none()
            && entry.publication.is_none() && entry.listing.is_none();
    }
    if matches!(entry.outcome,Outcome::AdminDecisionApplied{..}|Outcome::AdminDecisionSuperseded{..}|Outcome::AdminDecisionUnchanged{..}) {return false;}

    if let Some(r)=&entry.listing {
        let price=r.price.parse::<u128>().ok().filter(|n|n.to_string()==r.price);
        let fee=r.fee.parse::<u128>().ok().filter(|n|n.to_string()==r.fee);
        let valid=match &entry.outcome {
            Outcome::Pending|Outcome::Rejected=>true,
            Outcome::ListingChanged{event_id,bet_id,action,price}=>*event_id==r.event_id && *bet_id==r.bet_id && *action==r.action && price==&r.price,
            Outcome::ListingRefunded{event_id,bet_id,amount}=>*event_id==r.event_id && *bet_id==r.bet_id && r.action==ListingAction::Create && fee.is_some_and(|n|n>0) && amount==&r.fee,
            Outcome::ListingUnchanged{event_id,bet_id}=>*event_id==r.event_id && *bet_id==r.bet_id && r.action==ListingAction::Create && fee==Some(0),
            _=>false,
        };
        return r.event_id>0 && r.bet_id>0 && valid && match r.action {
            ListingAction::Create=>price.is_some_and(|n|n>0) && fee.is_some() && if fee==Some(0) {r.fee_recipient.is_empty()}else{valid_wallet(&r.fee_recipient)},
            ListingAction::Edit=>price.is_some_and(|n|n>0) && fee==Some(0) && r.fee_recipient.is_empty(),
            ListingAction::Cancel=>price==Some(0) && fee==Some(0) && r.fee_recipient.is_empty(),
        } && entry.bet.is_none() && entry.dispute.is_none() && entry.purchase.is_none() && entry.claim.is_none()
            && entry.settlement.is_none() && entry.finalization.is_none() && entry.timeout.is_none() && entry.resolution.is_none()
            && entry.cancellation.is_none() && entry.private_result.is_none() && entry.invitation_rejection.is_none() && entry.publication.is_none();
    }
    if matches!(entry.outcome,Outcome::ListingChanged{..}|Outcome::ListingRefunded{..}|Outcome::ListingUnchanged{..}) {return false;}

    if let Some(request) = &entry.publication {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::PublicationApproved {event_id,..} => *event_id == request.event_id,
            Outcome::PublicationRefunded {event_id,amount} => *event_id == request.event_id && amount == &request.amount,
            _ => false,
        };
        return request.event_id > 0 && request.amount.parse::<u128>().is_ok_and(|n|n>0 && n.to_string()==request.amount)
            && valid && entry.bet.is_none() && entry.dispute.is_none() && entry.purchase.is_none() && entry.claim.is_none()
            && entry.settlement.is_none() && entry.finalization.is_none() && entry.timeout.is_none() && entry.resolution.is_none()
            && entry.cancellation.is_none() && entry.private_result.is_none() && entry.invitation_rejection.is_none();
    }
    if matches!(entry.outcome, Outcome::PublicationApproved {..} | Outcome::PublicationRefunded {..}) { return false; }
    if let Some(request) = &entry.invitation_rejection {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::InvitationDeclined { event_id } => *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && valid && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none() && entry.finalization.is_none()
            && entry.timeout.is_none() && entry.resolution.is_none() && entry.cancellation.is_none() && entry.private_result.is_none();
    }
    if matches!(entry.outcome, Outcome::InvitationDeclined { .. }) { return false; }
    if let Some(request) = &entry.private_result {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::PrivateResultProposed { event_id, winner } => !request.confirm && *event_id == request.event_id && *winner == request.winner,
            Outcome::PrivateResultCooling { event_id, winner, cooling_end } => request.confirm && *event_id == request.event_id && *winner == request.winner && *cooling_end > 0,
            Outcome::PrivateResultResolved { event_id, winner } => request.confirm && *event_id == request.event_id && *winner == request.winner,
            Outcome::PrivateResultCancelled { event_id, refund_mode } => *event_id == request.event_id && [1,2].contains(refund_mode),
            Outcome::PrivateResultUnchanged { event_id } => *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && [1,2].contains(&request.winner) && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none() && entry.finalization.is_none()
            && entry.timeout.is_none() && entry.resolution.is_none() && entry.cancellation.is_none();
    }
    if matches!(entry.outcome, Outcome::PrivateResultProposed { .. } | Outcome::PrivateResultCooling { .. }
        | Outcome::PrivateResultResolved { .. } | Outcome::PrivateResultCancelled { .. } | Outcome::PrivateResultUnchanged { .. }) { return false; }
    if let Some(request) = &entry.cancellation {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::CancellationApplied { event_id, refund_mode } => *event_id == request.event_id
                && (*refund_mode == request.refund_mode || [1,2].contains(refund_mode)),
            Outcome::CancellationUnchanged { event_id } => *event_id == request.event_id,
            Outcome::CancellationObserved { event_id, refund_mode } => *event_id == request.event_id
                && *refund_mode == 3 && request.refund_mode == 3,
            _ => false,
        };
        return request.event_id > 0 && [3,4].contains(&request.refund_mode) && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none() && entry.finalization.is_none()
            && entry.timeout.is_none() && entry.resolution.is_none();
    }
    if matches!(entry.outcome, Outcome::CancellationApplied { .. } | Outcome::CancellationUnchanged { .. } | Outcome::CancellationObserved { .. }) { return false; }
    if let Some(request) = &entry.resolution {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::ResultAnnounced { event_id, winner, cooling_end } => *event_id == request.event_id && *winner == request.winner && *cooling_end > 0,
            Outcome::ResolutionCancelled { event_id, refund_mode } => *event_id == request.event_id && [1,2,6].contains(refund_mode),
            Outcome::ResolutionUnchanged { event_id } => *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && (1..=2).contains(&request.winner) && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none() && entry.finalization.is_none() && entry.timeout.is_none();
    }
    if matches!(entry.outcome, Outcome::ResultAnnounced { .. } | Outcome::ResolutionCancelled { .. } | Outcome::ResolutionUnchanged { .. }) { return false; }
    if let Some(request) = &entry.timeout {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::TimeoutApplied { event_id, refund_mode } => *event_id == request.event_id && *refund_mode == request.refund_mode,
            Outcome::TimeoutUnchanged { event_id } => request.refund_mode == 2 && *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && [1,2,4].contains(&request.refund_mode) && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none() && entry.finalization.is_none();
    }
    if matches!(entry.outcome, Outcome::TimeoutApplied { .. } | Outcome::TimeoutUnchanged { .. }) { return false; }
    if let Some(request) = &entry.finalization {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::EventFinalized { event_id, .. } | Outcome::FinalizationUnchanged { event_id } => *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && (1..=2).contains(&request.winner) && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && entry.settlement.is_none();
    }
    if matches!(entry.outcome, Outcome::EventFinalized { .. } | Outcome::FinalizationUnchanged { .. }) { return false; }
    if let Some(request) = &entry.settlement {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::SettlementAdvanced { event_id, next_index, total } => *event_id == request.event_id
                && *total == request.total && *next_index > request.start_index && *next_index <= *total,
            Outcome::SettlementUnchanged { event_id } => *event_id == request.event_id,
            _ => false,
        };
        return request.event_id > 0 && request.start_index < request.total && valid
            && entry.claim.is_none() && entry.bet.is_none() && entry.dispute.is_none() && entry.purchase.is_none();
    }
    if matches!(entry.outcome, Outcome::SettlementAdvanced { .. } | Outcome::SettlementUnchanged { .. }) { return false; }
    if let Some(claim) = &entry.claim {
        let valid = match &entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::PayoutEmpty { event_id } => *event_id == claim.event_id,
            Outcome::PayoutReceived { event_id, amount } => *event_id == claim.event_id
                && amount.parse::<u128>().is_ok_and(|n| n > 0 && n.to_string() == *amount),
            _ => false,
        };
        let valid_position = match (&claim.bet_id, &claim.expected_amount) {
            (None, None) => true, // Legacy claimWinnings receipt.
            (Some(id), Some(amount)) => *id > 0 && amount.parse::<u128>().is_ok_and(|n| n > 0 && n.to_string() == *amount)
                && match &entry.outcome { Outcome::PayoutReceived { amount: paid, .. } => paid == amount, _ => true },
            _ => false,
        };
        return valid_position && claim.event_id > 0 && entry.bet.is_none() && entry.dispute.is_none()
            && entry.purchase.is_none() && valid;
    }
    if matches!(entry.outcome, Outcome::PayoutReceived { .. } | Outcome::PayoutEmpty { .. }) { return false; }
    if let Some(purchase) = &entry.purchase {
        let valid_fee = match (purchase.sale_percent, purchase.fee_recipient.as_deref()) {
            (None, None) => true, // Purchases recorded before version 17 remain readable.
            (Some(percent), Some(recipient)) => percent <= 100 && valid_wallet(recipient)
                && recipient != format!("0:{}", "0".repeat(64)),
            _ => false,
        };
        let valid_result = match entry.outcome {
            Outcome::Pending | Outcome::Rejected | Outcome::Refunded => true,
            Outcome::PositionBought { bet_id } => bet_id == purchase.bet_id,
            _ => false,
        };
        return entry.bet.is_none() && entry.dispute.is_none() && purchase.event_id > 0
            && purchase.bet_id > 0 && valid_wallet(&purchase.seller)
            && !super::creation_receipt::same_address(&purchase.seller, &entry.wallet)
            && purchase.price.parse::<u128>().is_ok_and(|n| n > 0 && n.to_string() == purchase.price)
            && valid_fee && valid_result;
    }
    if matches!(entry.outcome, Outcome::PositionBought { .. }) { return false; }
    if let Some(dispute) = &entry.dispute {
        let valid_result = match entry.outcome {
            Outcome::Pending | Outcome::Rejected => true,
            Outcome::DisputeOpened { event_id } => event_id == dispute.event_id,
            _ => false,
        };
        return entry.bet.is_none() && entry.bet_token == 0 && dispute.event_id > 0 && valid_result;
    }
    if matches!(entry.outcome, Outcome::DisputeOpened { .. }) {
        return false;
    }

    match &entry.bet {
        None => !matches!(
            entry.outcome,
            Outcome::BetPlaced { .. } | Outcome::InvitationAccepted { .. } | Outcome::Refunded
        ),
        Some(bet) => {
            !matches!(
                (&entry.outcome, bet.invitation),
                (Outcome::BetPlaced { .. }, true) | (Outcome::InvitationAccepted { .. }, false)
            ) && bet.event_id > 0
                && bet.outcome_index > 0
                && bet
                    .amount
                    .parse::<u128>()
                    .is_ok_and(|n| n > 0 && n.to_string() == bet.amount)
                && !matches!(
                    entry.outcome,
                    Outcome::Created { .. }
                        | Outcome::BetPlaced { bet_id: 0 }
                        | Outcome::InvitationAccepted { bet_id: 0 }
                )
        }
    }
}

impl MarketJournal {
    pub fn init(&self, directory: &std::path::Path) -> Result<(), String> {
        let mut guard = self
            .path
            .lock()
            .map_err(|_| "Market operation journal unavailable")?;
        let path = directory.join("market_creations.v1.json");
        if !path.exists() {
            let empty = Journal {
                version: 27,
                exchange_entries:vec![],exchange_unidentified:vec![],
                exchange_admin_entries:vec![],exchange_admin_unidentified:false,
                entries: vec![], config_entries:vec![], config_legacy:None, withdraw_entries:vec![], withdraw_unidentified:false,ban_entries:vec![],ban_unidentified:false,transfer_entries:vec![],upgrade_entries:vec![],
            };
            crate::atomic_file::write_private(&path, &serde_json::to_vec(&empty).unwrap())
                .map_err(|_| "Cannot initialize market operation journal")?;
        }
        Self::read(&path)?;
        *guard = Some(path);
        Ok(())
    }
    fn read(path: &std::path::Path) -> Result<Journal, String> {
        let data = fs::read(path)
            .map_err(|_| "Cannot read market operation journal; new operations are blocked")?;
        Self::decode(&data)
    }
    fn decode(data:&[u8])->Result<Journal,String> {
        let journal: Journal = serde_json::from_slice(data)
            .map_err(|_| "Market operation journal is damaged; original file preserved")?;
        let mut ids = std::collections::HashSet::new();
        let mut pending_wallets:std::collections::HashSet<&str> = std::collections::HashSet::new();
        if !(1..=27).contains(&journal.version)
            || journal.version<27 && journal.entries.iter().any(|e|matches!(e.outcome,Outcome::CancellationObserved{..}))
            || journal.entries.len()+journal.config_entries.len()+journal.withdraw_entries.len()+journal.ban_entries.len()+journal.transfer_entries.len()+journal.exchange_admin_entries.len()+journal.exchange_entries.len()+journal.upgrade_entries.len() > 256
            || journal.version<26&&!journal.upgrade_entries.is_empty()
            || journal.upgrade_entries.iter().any(|e|!crate::blockchain::wallet_upgrade::valid(e)||!ids.insert(&e.message_id)
                ||e.outcome==crate::blockchain::wallet_upgrade::Outcome::Pending&&!pending_wallets.insert(&e.wallet))
            || journal.version<25&&(!journal.exchange_entries.is_empty()||!journal.exchange_unidentified.is_empty())
            || journal.exchange_unidentified.len()>256||journal.exchange_unidentified.iter().any(|w|!valid_wallet(w))
            || journal.exchange_entries.iter().any(|e|!super::exchange_user::valid_entry(e)||!ids.insert(&e.message_id)
                ||e.outcome==super::exchange_user::Outcome::Pending&&!pending_wallets.insert(&e.quote.wallet))
            || journal.exchange_admin_entries.len()>33
            || journal.version<24&&(!journal.exchange_admin_entries.is_empty()||journal.exchange_admin_unidentified)
            || journal.exchange_admin_entries.iter().any(|e|!super::exchange_admin::valid_entry(e)||!ids.insert(&e.message_id)
                ||e.outcome==super::ExchangeAdminOutcome::Pending&&!pending_wallets.insert(super::exchange_admin::address()))
            || journal.version<23 && !journal.transfer_entries.is_empty()
            || journal.transfer_entries.iter().any(|e|!crate::blockchain::wallet_transfer::valid_entry(e)||!ids.insert(&e.message_id)
                || e.outcome==crate::blockchain::wallet_transfer::TransferOutcome::Pending&&e.execution!=Some(true)&&!pending_wallets.insert(&e.wallet))
            || journal.ban_entries.len()>33
            || journal.version<22 && (!journal.ban_entries.is_empty()||journal.ban_unidentified)
            || journal.ban_entries.iter().any(|e|!super::admin_ban::valid_entry(e)||!ids.insert(&e.message_id)
                ||e.outcome==super::admin_ban::BanOutcome::Pending&&!pending_wallets.insert(crate::blockchain::PM_ADDRESS))
            || journal.withdraw_entries.len()>66
            || journal.version<21 && (!journal.withdraw_entries.is_empty()||journal.withdraw_unidentified)
            || journal.withdraw_entries.iter().any(|e|!super::admin_withdraw::valid_entry(e)||!ids.insert(&e.message_id)
                || e.outcome==super::admin_withdraw::WithdrawOutcome::Pending&&!pending_wallets.insert(super::admin_withdraw::source(&e.quote.source).unwrap()))
            || journal.config_entries.len()>33
            || journal.version<20 && (!journal.config_entries.is_empty()||journal.config_legacy.is_some())
            || journal.config_entries.iter().any(|e|!super::admin_config::valid_entry(e)||!ids.insert(&e.message_id)
                ||e.outcome==super::admin_config::ConfigOutcome::Pending&&!pending_wallets.insert(crate::blockchain::PM_ADDRESS))
            || journal.config_legacy.as_ref().is_some_and(|e|!super::admin_config::valid_legacy(e)
                ||e.request.message_id.as_ref().is_some_and(|id|!ids.insert(id)))
            || journal.entries.iter().any(|e| {
                !valid_operation(e)
                    || !valid_hash(&e.message_id)
                    || !valid_wallet(&e.wallet)
                    || !(1..=3).contains(&e.bet_token) && e.dispute.is_none()
                    || !ids.insert(&e.message_id)
                    || matches!(e.outcome, Outcome::Created { event_id: 0 })
                    || (e.outcome == Outcome::Pending && !pending_wallets.insert(&e.wallet))
            })
        {
            return Err("Invalid market operation journal; original file preserved".into());
        }
        Ok(journal)
    }
    fn access<T>(
        &self,
        action: impl FnOnce(&mut Journal) -> Result<(T, bool), String>,
    ) -> Result<T, String> {
        let guard = self
            .path
            .lock()
            .map_err(|_| "Market operation journal unavailable")?;
        let path = guard
            .as_ref()
            .ok_or("Market operation journal not initialized")?;
        let mut next = Self::read(path)?;
        let (result, write) = action(&mut next)?;
        if write {
            next.version = 27; // Old clients fail closed instead of ignoring pending operations.
            let encoded=serde_json::to_vec(&next).map_err(|_| "Cannot encode market operation journal")?;
            Self::decode(&encoded)?;
            crate::atomic_file::write_private(path,&encoded)
            .map_err(|_| "Cannot save market operation journal; do not retry the payment")?;
        }
        Ok(result)
    }
    fn transfer_busy(&self,wallet:&str)->Result<bool,String>{Ok(self.transfer_inflight.lock().map_err(|_|"WALLET_TRANSFER_JOURNAL")?.contains(wallet))}
    pub fn transfer_recheck_guard(&self)->Option<tokio::sync::MutexGuard<'_,Option<(String,String)>>>{self.transfer_recovery.try_lock().ok()}
    pub fn begin_transfer(&self,wallet:&str)->Result<TransferGuard<'_>,String>{
        let wallet=crate::blockchain::wallet_transfer::wallet_address(wallet)?;
        self.access(|j|{
            if Self::transfer_pending(j,&wallet)||Self::other_wallet_pending(j,&wallet){return Err("WALLET_TRANSFER_PENDING".into());}
            if !self.transfer_inflight.lock().map_err(|_|"WALLET_TRANSFER_JOURNAL")?.insert(wallet.clone()){return Err("WALLET_TRANSFER_PENDING".into());}
            Ok(((),false))
        })?;
        Ok(TransferGuard{journal:self,wallet})
    }
    fn transfer_pending(j:&Journal,wallet:&str)->bool {
        j.transfer_entries.iter().any(|e|e.wallet==wallet&&e.outcome==crate::blockchain::wallet_transfer::TransferOutcome::Pending&&e.execution!=Some(true))
            ||Self::exchange_pending(j,wallet)
            ||j.upgrade_entries.iter().any(|e|e.wallet==wallet&&e.outcome==crate::blockchain::wallet_upgrade::Outcome::Pending)
    }
    fn other_wallet_pending(j:&Journal,wallet:&str)->bool {
        j.entries.iter().any(|e|e.wallet==wallet&&e.outcome==Outcome::Pending)
            ||j.withdraw_entries.iter().any(|e|super::admin_withdraw::source(&e.quote.source).ok()==Some(wallet)&&e.outcome==super::admin_withdraw::WithdrawOutcome::Pending)
            ||wallet==crate::blockchain::PM_ADDRESS&&Self::config_blocked(j)
            ||wallet==super::exchange_admin::address()&&(Self::exchange_admin_pending(j)||j.withdraw_unidentified)
    }
    pub fn transfer_state(&self,wallet:&str)->Result<crate::blockchain::wallet_transfer::TransferState,String> {
        let wallet=crate::blockchain::wallet_transfer::wallet_address(wallet)?;
        self.access(|j|{let other_pending=Self::other_wallet_pending(j,&wallet);Ok((crate::blockchain::wallet_transfer::TransferState{
            entries:j.transfer_entries.iter().filter(|e|e.wallet==wallet).cloned().collect(),blocked:Self::transfer_pending(j,&wallet)||other_pending||self.transfer_busy(&wallet)?,other_pending},false))})
    }
    pub fn upgrade_state(&self,wallet:&str)->Result<crate::blockchain::wallet_upgrade::State,String> {
        let wallet=crate::blockchain::wallet_transfer::wallet_address(wallet)?;
        self.access(|j|{
            let pending=j.upgrade_entries.iter().any(|e|e.wallet==wallet&&e.outcome==crate::blockchain::wallet_upgrade::Outcome::Pending);
            let other_pending=Self::other_wallet_pending(j,&wallet)||Self::exchange_pending(j,&wallet)
                ||j.transfer_entries.iter().any(|e|e.wallet==wallet&&e.outcome==crate::blockchain::wallet_transfer::TransferOutcome::Pending&&e.execution!=Some(true))||self.transfer_busy(&wallet)?;
            Ok((crate::blockchain::wallet_upgrade::State{entries:j.upgrade_entries.iter().filter(|e|e.wallet==wallet).cloned().collect(),blocked:pending||other_pending,other_pending},false))
        })
    }
    pub fn reserve_upgrade(&self,e:crate::blockchain::wallet_upgrade::Operation)->Result<(),String> {
        use crate::blockchain::wallet_upgrade::{valid,Outcome};
        if !valid(&e)||e.outcome!=Outcome::Pending{return Err("WALLET_UPDATE_JOURNAL".into());}
        self.access(|j|{
            if Self::transfer_pending(j,&e.wallet)||Self::other_wallet_pending(j,&e.wallet){return Err("WALLET_UPDATE_PENDING".into());}
            let done:Vec<_>=j.upgrade_entries.iter().enumerate().filter(|(_,a)|a.wallet==e.wallet&&a.outcome!=Outcome::Pending).map(|(i,_)|i).collect();
            for i in done.iter().rev().skip(32){j.upgrade_entries.remove(*i);}
            j.upgrade_entries.push(e);Ok(((),true))
        })
    }
    pub fn finish_upgrade(&self,e:crate::blockchain::wallet_upgrade::Operation)->Result<(),String> {
        use crate::blockchain::wallet_upgrade::{valid,Outcome};
        if !valid(&e)||e.outcome==Outcome::Pending{return Err("WALLET_UPDATE_JOURNAL".into());}
        self.access(|j|{
            let old=j.upgrade_entries.iter_mut().find(|a|a.message_id==e.message_id).ok_or("WALLET_UPDATE_JOURNAL")?;
            let mut immutable=e.clone();immutable.outcome=old.outcome.clone();
            if immutable!=*old||old.outcome!=Outcome::Pending&&old.outcome!=e.outcome{return Err("WALLET_UPDATE_JOURNAL".into());}
            *old=e;Ok(((),true))
        })
    }
    pub fn reserve_transfer(&self,entry:crate::blockchain::wallet_transfer::TransferOperation)->Result<(),String> {
        use crate::blockchain::wallet_transfer::{valid_entry,TransferOutcome};
        if !valid_entry(&entry)||entry.outcome!=TransferOutcome::Pending||entry.execution.is_some()||entry.progress.iter().any(|p|p.message_id.is_some()) {return Err("WALLET_TRANSFER_JOURNAL".into());}
        self.access(|j|{
            if Self::transfer_pending(j,&entry.wallet)||Self::other_wallet_pending(j,&entry.wallet){return Err("WALLET_TRANSFER_PENDING".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.config_entries.iter().any(|e|e.message_id==entry.message_id)||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id){return Err("WALLET_TRANSFER_JOURNAL".into());}
            let done:Vec<_>=j.transfer_entries.iter().enumerate().filter(|(_,e)|e.wallet==entry.wallet&&e.outcome!=TransferOutcome::Pending).map(|(i,_)|i).collect();
            for i in done.iter().rev().skip(32){j.transfer_entries.remove(*i);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256 {return Err("WALLET_TRANSFER_JOURNAL".into());}
            j.transfer_entries.push(entry);Ok(((),true))
        })
    }
    pub fn update_transfer(&self,update:crate::blockchain::wallet_transfer::TransferOperation)->Result<(),String> {
        use crate::blockchain::wallet_transfer::{valid_entry,TransferOutcome,DeliveryStatus};
        if !valid_entry(&update){return Err("WALLET_TRANSFER_JOURNAL".into());}
        self.access(|j|{
            let old=j.transfer_entries.iter_mut().find(|e|e.message_id==update.message_id).ok_or("WALLET_TRANSFER_JOURNAL")?;
            let mut immutable=update.clone();immutable.execution=old.execution;immutable.progress=old.progress.clone();immutable.outcome=old.outcome.clone();
            if &immutable!=old||old.execution.is_some()&&old.execution!=update.execution
                ||old.progress.iter().zip(&update.progress).any(|(a,b)|a.status!=DeliveryStatus::Pending&&a!=b||a.message_id.is_some()&&a.message_id!=b.message_id)
                ||old.outcome!=TransferOutcome::Pending&&old!=&update {return Err("WALLET_TRANSFER_JOURNAL".into());}
            if old==&update{return Ok(((),false));}*old=update;Ok(((),true))
        })
    }

    fn exchange_pending(j:&Journal,wallet:&str)->bool {
        j.exchange_unidentified.iter().any(|w|w==wallet)||j.exchange_entries.iter().any(|e|e.quote.wallet==wallet&&e.outcome==super::exchange_user::Outcome::Pending)
    }
    pub fn exchange_state(&self,wallet:&str)->Result<super::exchange_user::State,String>{
        let wallet=crate::blockchain::wallet_transfer::wallet_address(wallet)?;
        self.access(|j|{let other_pending=Self::other_wallet_pending(j,&wallet)||j.transfer_entries.iter().any(|e|e.wallet==wallet&&e.outcome==crate::blockchain::wallet_transfer::TransferOutcome::Pending&&e.execution!=Some(true))||self.transfer_busy(&wallet)?;
            Ok((super::exchange_user::State{entries:j.exchange_entries.iter().filter(|e|e.quote.wallet==wallet).cloned().collect(),blocked:Self::exchange_pending(j,&wallet)||other_pending,other_pending,unidentified:j.exchange_unidentified.contains(&wallet)},false))})
    }
    pub fn quarantine_exchange(&self,wallet:&str)->Result<(),String>{
        let wallet=crate::blockchain::wallet_transfer::wallet_address(wallet)?;
        self.access(|j|{if j.exchange_unidentified.contains(&wallet){return Ok(((),false));}if j.exchange_unidentified.len()>=256{return Err("EXCHANGE_JOURNAL".into());}j.exchange_unidentified.push(wallet);Ok(((),true))})
    }
    pub fn reserve_exchange(&self,e:super::exchange_user::Operation)->Result<(),String>{
        use super::exchange_user::{valid_entry,Outcome as SwapOutcome};
        if !valid_entry(&e)||e.outcome!=SwapOutcome::Pending{return Err("EXCHANGE_JOURNAL".into());}
        self.access(|j|{
            if Self::transfer_pending(j,&e.quote.wallet)||Self::other_wallet_pending(j,&e.quote.wallet){return Err("EXCHANGE_PENDING".into());}
            if j.exchange_entries.iter().any(|a|a.message_id==e.message_id)||j.transfer_entries.iter().any(|a|a.message_id==e.message_id)||j.entries.iter().any(|a|a.message_id==e.message_id)
                ||j.exchange_admin_entries.iter().any(|a|a.message_id==e.message_id)||j.withdraw_entries.iter().any(|a|a.message_id==e.message_id)||j.ban_entries.iter().any(|a|a.message_id==e.message_id)||j.config_entries.iter().any(|a|a.message_id==e.message_id)||j.config_legacy.as_ref().and_then(|a|a.request.message_id.as_ref())==Some(&e.message_id){return Err("EXCHANGE_JOURNAL".into());}
            let done:Vec<_>=j.exchange_entries.iter().enumerate().filter(|(_,a)|a.quote.wallet==e.quote.wallet&&a.outcome!=SwapOutcome::Pending).map(|(i,_)|i).collect();
            for i in done.iter().rev().skip(32){j.exchange_entries.remove(*i);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256{return Err("EXCHANGE_JOURNAL".into());}
            j.exchange_entries.push(e);Ok(((),true))
        })
    }
    pub fn update_exchange(&self,update:super::exchange_user::Operation)->Result<(),String>{
        if !super::exchange_user::valid_entry(&update){return Err("EXCHANGE_JOURNAL".into());}
        self.access(|j|{
            let old=j.exchange_entries.iter_mut().find(|e|e.message_id==update.message_id).ok_or("EXCHANGE_JOURNAL")?;
            let mut immutable=update.clone();immutable.outcome=old.outcome.clone();immutable.received_nano=old.received_nano.clone();immutable.receipt_id=old.receipt_id.clone();
            if &immutable!=old||old.outcome!=super::exchange_user::Outcome::Pending&&old!=&update{return Err("EXCHANGE_JOURNAL".into());}
            if old==&update{return Ok(((),false));}*old=update;Ok(((),true))
        })
    }

    fn exchange_admin_pending(j:&Journal)->bool {j.exchange_admin_unidentified||j.exchange_admin_entries.iter().any(|e|e.outcome==super::ExchangeAdminOutcome::Pending)}
    pub fn exchange_admin_state(&self)->Result<super::ExchangeAdminState,String>{
        self.access(|j|Ok((super::ExchangeAdminState{entries:j.exchange_admin_entries.clone(),unidentified:j.exchange_admin_unidentified,
            blocked:Self::exchange_admin_pending(j)||Self::other_wallet_pending(j,super::exchange_admin::address())||Self::transfer_pending(j,super::exchange_admin::address())},false)))
    }
    pub fn quarantine_exchange_admin(&self)->Result<(),String>{self.access(|j|{j.exchange_admin_unidentified=true;Ok(((),true))})}
    pub fn reserve_exchange_admin(&self,entry:super::ExchangeAdminOperation)->Result<(),String>{
        if !super::exchange_admin::valid_entry(&entry)||entry.outcome!=super::ExchangeAdminOutcome::Pending{return Err("EXCHANGE_ADMIN_INVALID".into());}
        self.access(|j|{
            let address=super::exchange_admin::address();
            if Self::other_wallet_pending(j,address)||Self::transfer_pending(j,address)||self.transfer_busy(address)?{return Err("EXCHANGE_ADMIN_BLOCKED".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)||j.config_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id){return Err("EXCHANGE_ADMIN_INVALID".into());}
            if j.exchange_admin_entries.len()>32{j.exchange_admin_entries.drain(..j.exchange_admin_entries.len()-32);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256{return Err("EXCHANGE_ADMIN_BLOCKED".into());}
            j.exchange_admin_entries.push(entry);Ok(((),true))
        })
    }
    pub fn finish_exchange_admin(&self,id:&str,outcome:super::ExchangeAdminOutcome)->Result<(),String>{
        if outcome==super::ExchangeAdminOutcome::Pending{return Err("EXCHANGE_ADMIN_INVALID".into());}
        self.access(|j|{
            let e=j.exchange_admin_entries.iter_mut().find(|e|e.message_id==id).ok_or("EXCHANGE_ADMIN_MISSING")?;
            if e.outcome!=super::ExchangeAdminOutcome::Pending{return if e.outcome==outcome{Ok(((),false))}else{Err("EXCHANGE_ADMIN_CONFLICT".into())};}
            e.outcome=outcome;Ok(((),true))
        })
    }

    pub fn quarantine_ban(&self)->Result<(),String>{self.access(|j|{j.ban_unidentified=true;Ok(((),true))})}
    pub fn ban_state(&self)->Result<super::admin_ban::BanState,String> {
        self.access(|j|Ok((super::admin_ban::BanState{entries:j.ban_entries.clone(),unidentified:j.ban_unidentified,blocked:Self::config_blocked(j)
            || j.entries.iter().any(|e|e.wallet==crate::blockchain::PM_ADDRESS&&e.outcome==Outcome::Pending)},false)))
    }
    pub fn reserve_ban(&self,entry:super::admin_ban::BanOperation)->Result<(),String> {
        if !super::admin_ban::valid_entry(&entry)||entry.outcome!=super::admin_ban::BanOutcome::Pending {return Err("ADMIN_BAN_INVALID".into());}
        self.access(|j| {
            if Self::config_blocked(j)||j.entries.iter().any(|e|e.wallet==crate::blockchain::PM_ADDRESS&&e.outcome==Outcome::Pending) {return Err("ADMIN_BAN_BLOCKED".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)||j.entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.config_entries.iter().any(|e|e.message_id==entry.message_id)||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id) {return Err("ADMIN_BAN_DUPLICATE".into());}
            if j.ban_entries.len()>32 {j.ban_entries.drain(..j.ban_entries.len()-32);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256 {return Err("ADMIN_BAN_CAPACITY".into());}
            j.ban_entries.push(entry);Ok(((),true))
        })
    }
    pub fn finish_ban(&self,id:&str,outcome:super::admin_ban::BanOutcome)->Result<(),String> {
        if outcome==super::admin_ban::BanOutcome::Pending {return Err("ADMIN_BAN_INVALID".into());}
        self.access(|j| {
            let e=j.ban_entries.iter_mut().find(|e|e.message_id==id).ok_or("ADMIN_BAN_MISSING")?;
            if e.outcome!=super::admin_ban::BanOutcome::Pending {return if e.outcome==outcome {Ok(((),false))}else{Err("ADMIN_BAN_CONFLICT".into())};}
            let mut updated=e.clone();updated.outcome=outcome;
            if !super::admin_ban::valid_entry(&updated) {return Err("ADMIN_BAN_INVALID".into());}
            *e=updated;Ok(((),true))
        })
    }
    pub fn config_state(&self) -> Result<super::admin_config::AdminConfigState,String> {
        self.access(|j|Ok((super::admin_config::AdminConfigState {entries:j.config_entries.clone(),legacy:j.config_legacy.clone(),blocked:Self::config_blocked(j)
            || j.entries.iter().any(|e|e.wallet==crate::blockchain::PM_ADDRESS && e.outcome==Outcome::Pending)},false)))
    }
    fn config_blocked(j:&Journal)->bool {
        j.ban_unidentified || j.ban_entries.iter().any(|e|e.outcome==super::admin_ban::BanOutcome::Pending) || j.config_entries.iter().any(|e|e.outcome==super::admin_config::ConfigOutcome::Pending)
            || j.config_legacy.as_ref().is_some_and(|e|e.outcome==super::admin_config::ConfigOutcome::Pending)
    }
    pub fn migrate_config(&self,input:super::admin_config::LegacyConfigInput)->Result<(),String> {
        let entry=super::admin_config::LegacyConfigRecord {request:input,outcome:super::admin_config::ConfigOutcome::Pending};
        if !super::admin_config::valid_legacy(&entry){return Err("ADMIN_CONFIG_LEGACY".into());}
        self.access(|j|{
            if let Some(old)=&j.config_legacy {
                if old.request==entry.request {return Ok(((),false));}
                if old.outcome==super::admin_config::ConfigOutcome::Pending{return Err("ADMIN_CONFIG_LEGACY".into());}
            }
            if let Some(id)=&entry.request.message_id {
                if j.exchange_entries.iter().any(|e|&e.message_id==id)||j.exchange_admin_entries.iter().any(|e|&e.message_id==id)||j.transfer_entries.iter().any(|e|&e.message_id==id)||j.ban_entries.iter().any(|e|&e.message_id==id)||j.withdraw_entries.iter().any(|e|&e.message_id==id)||j.entries.iter().any(|e|&e.message_id==id){return Err("ADMIN_CONFIG_LEGACY".into());}
                if let Some(old)=j.config_entries.iter().find(|e|&e.message_id==id) {
                    if old.key!=entry.request.key || old.new_value!=entry.request.value {return Err("ADMIN_CONFIG_LEGACY".into());}return Ok(((),false));
                }
            }
            j.config_legacy=Some(entry);Ok(((),true))
        })
    }
    pub fn reserve_config(&self,entry:super::admin_config::ConfigOperation)->Result<(),String> {
        if !super::admin_config::valid_entry(&entry)||entry.outcome!=super::admin_config::ConfigOutcome::Pending{return Err("ADMIN_CONFIG_INVALID".into());}
        self.access(|j|{
            if Self::config_blocked(j)||j.entries.iter().any(|e|e.wallet==crate::blockchain::PM_ADDRESS && e.outcome==Outcome::Pending){return Err("ADMIN_CONFIG_PENDING".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)||j.entries.iter().any(|e|e.message_id==entry.message_id)||j.config_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id){return Err("ADMIN_CONFIG_DUPLICATE".into());}
            if j.config_entries.len()>32 {j.config_entries.drain(..j.config_entries.len()-32);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256{return Err("ADMIN_CONFIG_CAPACITY".into());}
            j.config_entries.push(entry);Ok(((),true))
        })
    }
    pub fn finish_config(&self,id:&str,outcome:super::admin_config::ConfigOutcome)->Result<(),String> {
        if outcome==super::admin_config::ConfigOutcome::Pending{return Err("ADMIN_CONFIG_INVALID".into());}
        self.access(|j|{
            let e=j.config_entries.iter_mut().find(|e|e.message_id==id).ok_or("ADMIN_CONFIG_MISSING")?;
            if e.outcome!=super::admin_config::ConfigOutcome::Pending {
                return if e.outcome==outcome {Ok(((),false))}else{Err("ADMIN_CONFIG_CONFLICT".into())};
            }
            let mut updated=e.clone();updated.outcome=outcome;
            if !super::admin_config::valid_entry(&updated){return Err("ADMIN_CONFIG_INVALID".into());}
            *e=updated;Ok(((),true))
        })
    }
    pub fn finish_legacy_config(&self,request:&super::admin_config::LegacyConfigInput,outcome:super::admin_config::ConfigOutcome)->Result<(),String> {
        if outcome==super::admin_config::ConfigOutcome::Pending{return Err("ADMIN_CONFIG_INVALID".into());}
        self.access(|j|{
            let e=j.config_legacy.as_mut().ok_or("ADMIN_CONFIG_MISSING")?;
            if &e.request!=request{return Err("ADMIN_CONFIG_CONFLICT".into());}
            if e.outcome!=super::admin_config::ConfigOutcome::Pending{return if e.outcome==outcome {Ok(((),false))}else{Err("ADMIN_CONFIG_CONFLICT".into())};}
            let mut updated=e.clone();updated.outcome=outcome;
            if !super::admin_config::valid_legacy(&updated){return Err("ADMIN_CONFIG_INVALID".into());}
            *e=updated;Ok(((),true))
        })
    }

    pub fn withdraw_state(&self)->Result<super::admin_withdraw::WithdrawState,String>{
        self.access(|j|{
            let blocked_sources=["pm","msig","exchange"].into_iter().filter(|src|j.withdraw_unidentified || super::admin_withdraw::source(src).is_ok_and(|address|
                (address==super::exchange_admin::address()&&Self::exchange_admin_pending(j))||j.withdraw_entries.iter().any(|e|e.quote.source==*src&&e.outcome==super::admin_withdraw::WithdrawOutcome::Pending)
                ||j.entries.iter().any(|e|e.wallet==address&&e.outcome==Outcome::Pending))).map(str::to_owned).collect();
            Ok((super::admin_withdraw::WithdrawState{entries:j.withdraw_entries.clone(),blocked_sources,unidentified:j.withdraw_unidentified},false))
        })
    }
    pub fn quarantine_withdraw(&self)->Result<(),String>{self.access(|j|{j.withdraw_unidentified=true;Ok(((),true))})}
    pub fn reserve_withdraw(&self,entry:super::admin_withdraw::WithdrawOperation)->Result<(),String>{
        if !super::admin_withdraw::valid_entry(&entry)||entry.outcome!=super::admin_withdraw::WithdrawOutcome::Pending{return Err("WITHDRAW_INVALID".into());}
        self.access(|j|{
            let address=super::admin_withdraw::source(&entry.quote.source)?;
            if Self::transfer_pending(j,address)||self.transfer_busy(address)?{return Err("WALLET_TRANSFER_PENDING".into());}
            if (address==super::exchange_admin::address()&&Self::exchange_admin_pending(j))||j.withdraw_unidentified||j.withdraw_entries.iter().any(|e|e.quote.source==entry.quote.source&&e.outcome==super::admin_withdraw::WithdrawOutcome::Pending)
                ||j.entries.iter().any(|e|e.wallet==address&&e.outcome==Outcome::Pending){return Err("WITHDRAW_PENDING".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)||j.entries.iter().any(|e|e.message_id==entry.message_id)||j.config_entries.iter().any(|e|e.message_id==entry.message_id)
                ||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id){return Err("WITHDRAW_DUPLICATE".into());}
            let done:Vec<_>=j.withdraw_entries.iter().enumerate().filter(|(_,e)|e.quote.source==entry.quote.source).map(|(i,_)|i).collect();
            for i in done.iter().rev().skip(32){j.withdraw_entries.remove(*i);}
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len()>=256{return Err("WITHDRAW_CAPACITY".into());}
            j.withdraw_entries.push(entry);Ok(((),true))
        })
    }
    pub fn finish_withdraw(&self,id:&str,outcome:super::admin_withdraw::WithdrawOutcome)->Result<(),String>{
        if outcome==super::admin_withdraw::WithdrawOutcome::Pending{return Err("WITHDRAW_INVALID".into());}
        self.access(|j|{
            let e=j.withdraw_entries.iter_mut().find(|e|e.message_id==id).ok_or("WITHDRAW_MISSING")?;
            if e.outcome!=super::admin_withdraw::WithdrawOutcome::Pending{return if e.outcome==outcome {Ok(((),false))}else{Err("WITHDRAW_CONFLICT".into())};}
            let mut next=e.clone();next.outcome=outcome;if !super::admin_withdraw::valid_entry(&next){return Err("WITHDRAW_INVALID".into());}*e=next;Ok(((),true))
        })
    }

    pub fn list(&self, wallet: &str) -> Result<Vec<MarketOperation>, String> {
        if !valid_wallet(wallet) {
            return Err("Invalid wallet".into());
        }
        self.access(|j| {
            Ok((
                j.entries
                    .iter()
                    .filter(|e| e.wallet == wallet)
                    .cloned()
                    .collect(),
                false,
            ))
        })
    }
    pub fn ensure_clear(&self, wallet: &str) -> Result<(), String> {
        if wallet==super::exchange_admin::address()&&self.access(|j|Ok((Self::exchange_admin_pending(j)||j.withdraw_unidentified,false)))?{return Err("EXCHANGE_ADMIN_BLOCKED".into());}
        if self.transfer_busy(wallet)?{return Err("WALLET_TRANSFER_PENDING".into());}
        if self.access(|j|Ok((Self::transfer_pending(j,wallet),false)))? {return Err("WALLET_TRANSFER_PENDING".into());}
        if wallet==crate::blockchain::PM_ADDRESS && self.access(|j|Ok((Self::config_blocked(j),false)))? {return Err("ADMIN_CONFIG_PENDING".into());}
        if self.access(|j|Ok((j.withdraw_entries.iter().any(|e|super::admin_withdraw::source(&e.quote.source).ok()==Some(wallet)&&e.outcome==super::admin_withdraw::WithdrawOutcome::Pending),false)))? {return Err("WITHDRAW_PENDING".into());}
        if let Some(entry) = self
            .list(wallet)?
            .iter()
            .find(|e| e.outcome == Outcome::Pending)
        {
            return Err(super::creation_receipt::pending_error(&entry.message_id));
        }
        Ok(())
    }
    // This atomic check-and-write MUST finish before any network send.
    pub fn reserve(&self, entry: MarketOperation) -> Result<(), String> {
        if !valid_operation(&entry)
            || entry.purchase.as_ref().is_some_and(|purchase|
                purchase.sale_percent.is_none() || purchase.fee_recipient.is_none())
            || !valid_hash(&entry.message_id)
            || !valid_wallet(&entry.wallet)
            || !(1..=3).contains(&entry.bet_token) && entry.dispute.is_none()
            || entry.outcome != Outcome::Pending
        {
            return Err("Invalid operation reservation".into());
        }
        self.access(|j| {
            if Self::transfer_pending(j,&entry.wallet)||self.transfer_busy(&entry.wallet)?{return Err("WALLET_TRANSFER_PENDING".into());}
            if entry.wallet==super::exchange_admin::address()&&(Self::exchange_admin_pending(j)||j.withdraw_unidentified){return Err("EXCHANGE_ADMIN_BLOCKED".into());}
            if entry.wallet==crate::blockchain::PM_ADDRESS && Self::config_blocked(j){return Err("ADMIN_CONFIG_PENDING".into());}
            if j.exchange_entries.iter().any(|e|e.message_id==entry.message_id)||j.exchange_admin_entries.iter().any(|e|e.message_id==entry.message_id)||j.transfer_entries.iter().any(|e|e.message_id==entry.message_id)||j.ban_entries.iter().any(|e|e.message_id==entry.message_id)||j.withdraw_entries.iter().any(|e|e.message_id==entry.message_id)||j.config_entries.iter().any(|e|e.message_id==entry.message_id)||j.config_legacy.as_ref().and_then(|e|e.request.message_id.as_ref())==Some(&entry.message_id){return Err("Operation already recorded".into());}
            if j.withdraw_entries.iter().any(|e|super::admin_withdraw::source(&e.quote.source).ok()==Some(entry.wallet.as_str())&&e.outcome==super::admin_withdraw::WithdrawOutcome::Pending){return Err("WITHDRAW_PENDING".into());}
            if let Some(existing) = j
                .entries
                .iter()
                .find(|e| e.wallet == entry.wallet && e.outcome == Outcome::Pending)
            {
                return Err(super::creation_receipt::pending_error(&existing.message_id));
            }
            if j.entries.iter().any(|e| e.message_id == entry.message_id) {
                return Err("Operation already recorded".into());
            }
            // Retain the last 32 resolved entries per wallet, never prune pending.
            let completed: Vec<_> = j
                .entries
                .iter()
                .enumerate()
                .filter(|(_, e)| e.wallet == entry.wallet && e.outcome != Outcome::Pending)
                .map(|(i, _)| i)
                .collect();
            for i in completed.iter().rev().skip(32) {
                j.entries.remove(*i);
            }
            if j.entries.len()+j.config_entries.len()+j.withdraw_entries.len()+j.ban_entries.len()+j.transfer_entries.len()+j.exchange_admin_entries.len()+j.exchange_entries.len()+j.upgrade_entries.len() >= 256 {
                return Err("Market operation journal capacity reached".into());
            }
            j.entries.push(entry);
            Ok(((), true))
        })
    }
    pub fn finish(&self, wallet: &str, message_id: &str, outcome: Outcome) -> Result<(), String> {
        if outcome == Outcome::Pending || matches!(outcome, Outcome::Created { event_id: 0 }) {
            return Err("Invalid result".into());
        }
        self.access(|j| {
            let entry = j
                .entries
                .iter_mut()
                .find(|e| e.wallet == wallet && e.message_id == message_id)
                .ok_or("Operation not found for this wallet")?;
            if entry.outcome != Outcome::Pending {
                return if entry.outcome == outcome {
                    Ok(((), false))
                } else {
                    Err("Conflicting operation result".into())
                };
            }
            let mut updated = entry.clone();
            updated.outcome = outcome;
            if !valid_operation(&updated) {
                return Err("Result does not match operation".into());
            }
            *entry = updated;
            Ok(((), true))
        })
    }
}

// Both futures are lazy: a failed reservation never polls the network send.
pub(super) async fn record_and_confirm(
    journal: &MarketJournal,
    entry: MarketOperation,
    send: impl std::future::Future<Output = Result<String, String>>,
    observe: impl std::future::Future<Output = Result<u64, String>>,
) -> Result<(String, u64), String> {
    journal.reserve(entry.clone())?;
    // A lost HTTP response cannot prove that the message was not executed.
    let _send_result = send.await;
    let result = observe.await;
    let outcome = match &result {
        Ok(id) => Some(if entry.purchase.is_some() {
            Outcome::PositionBought { bet_id: *id }
        } else if entry.dispute.is_some() {
            Outcome::DisputeOpened { event_id: *id }
        } else if entry.bet.as_ref().is_some_and(|bet| bet.invitation) {
            Outcome::InvitationAccepted { bet_id: *id }
        } else if entry.bet.is_some() {
            Outcome::BetPlaced { bet_id: *id }
        } else {
            Outcome::Created { event_id: *id }
        }),
        Err(error) if error.starts_with(super::creation_receipt::REFUNDED_PREFIX) => {
            Some(Outcome::Refunded)
        }
        Err(error) if !error.starts_with(super::creation_receipt::PENDING_PREFIX) => {
            Some(Outcome::Rejected)
        }
        _ => None,
    };
    if let Some(outcome) = outcome {
        journal
            .finish(&entry.wallet, &entry.message_id, outcome)
            .map_err(|_| super::creation_receipt::pending_error(&entry.message_id))?;
    }
    result.map(|id| (format!("accepted:{}", entry.message_id), id))
}

// A claim has its own terminal zero-payment result, never presented as money received.
pub(super) async fn record_claim(
    journal: &MarketJournal, entry: MarketOperation,
    send: impl std::future::Future<Output = Result<String, String>>,
    observe: impl std::future::Future<Output = Result<Option<String>, String>>,
) -> Result<Outcome, String> {
    let event_id = entry.claim.as_ref().ok_or("Invalid claim request")?.event_id;
    journal.reserve(entry.clone())?;
    let _send_result = send.await;
    let result = observe.await;
    let outcome = match &result {
        Ok(Some(amount)) => Outcome::PayoutReceived { event_id, amount: amount.clone() },
        Ok(None) => Outcome::PayoutEmpty { event_id },
        Err(error) if error.starts_with(super::creation_receipt::PENDING_PREFIX) => return Err(error.clone()),
        Err(_) => Outcome::Rejected,
    };
    journal.finish(&entry.wallet, &entry.message_id, outcome.clone())
        .map_err(|_| super::creation_receipt::pending_error(&entry.message_id))?;
    result.map(|_| outcome)
}

pub(super) async fn record_progress(
    journal: &MarketJournal, entry: MarketOperation,
    send: impl std::future::Future<Output = Result<String, String>>,
    observe: impl std::future::Future<Output = Result<Outcome, String>>,
) -> Result<Outcome, String> {
    if entry.settlement.is_none() && entry.finalization.is_none() && entry.timeout.is_none() && entry.resolution.is_none() && entry.cancellation.is_none() && entry.private_result.is_none() && entry.invitation_rejection.is_none() && entry.publication.is_none() && entry.listing.is_none() && entry.admin.is_none() { return Err("Invalid progress request".into()); }
    journal.reserve(entry.clone())?;
    let _send_result = send.await;
    let result = observe.await;
    let outcome = match &result {
        Ok(outcome) => outcome.clone(),
        Err(error) if error.starts_with(super::creation_receipt::PENDING_PREFIX) => return Err(error.clone()),
        Err(_) => Outcome::Rejected,
    };
    journal.finish(&entry.wallet, &entry.message_id, outcome)
        .map_err(|_| super::creation_receipt::pending_error(&entry.message_id))?;
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atomic_file::tests::TestDir;
    fn entry(n: u8, wallet: u8) -> MarketOperation {
        MarketOperation {
            message_id: format!("{n:064x}"),
            wallet: format!("0:{wallet:064x}"),
            private: false,
            deadline: 2000,
            bet_token: 1,
            expires_at: 1000,
            created_at: 1,
            outcome: Outcome::Pending,
            bet: None,
            dispute: None,
            purchase: None,
            claim: None,
            settlement: None,
            finalization: None,
            timeout: None,
            resolution: None,
            cancellation: None,
            private_result: None,
            invitation_rejection: None,
            publication: None,
            listing: None,
            admin: None,
        }
    }
    #[test]
    fn restart_keeps_block_and_confirmed_result_releases_it() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let first = entry(1, 1);
        journal.reserve(first.clone()).unwrap();
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert!(restarted.reserve(entry(2, 1)).is_err());
        assert!(restarted.ensure_clear(&first.wallet).is_err());
        restarted.reserve(entry(3, 2)).unwrap();
        assert_eq!(restarted.list(&first.wallet).unwrap().len(), 1);
        restarted
            .finish(
                &first.wallet,
                &first.message_id,
                Outcome::Created { event_id: 99 },
            )
            .unwrap();
        restarted
            .finish(
                &first.wallet,
                &first.message_id,
                Outcome::Created { event_id: 99 },
            )
            .unwrap();
        assert!(restarted
            .finish(&first.wallet, &first.message_id, Outcome::Rejected)
            .is_err());
        restarted.ensure_clear(&first.wallet).unwrap();
        restarted.reserve(entry(2, 1)).unwrap();
    }
    #[test]
    fn corruption_and_unreadable_journal_never_allow_creation() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let path = dir.0.join("market_creations.v1.json");
        journal.reserve(entry(1, 1)).unwrap();
        fs::write(&path, b"broken").unwrap();
        assert!(journal.reserve(entry(2, 1)).is_err());
        assert!(MarketJournal::default().init(&dir.0).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"broken");
        fs::remove_file(&path).unwrap();
        fs::create_dir(&path).unwrap();
        assert!(journal.reserve(entry(3, 1)).is_err());
    }
    #[test]
    fn parallel_reservations_allow_only_one_send_and_store_no_secrets() {
        let dir = TestDir::new();
        let journal = std::sync::Arc::new(MarketJournal::default());
        journal.init(&dir.0).unwrap();
        let threads = (1..=8)
            .map(|n| {
                let j = journal.clone();
                std::thread::spawn(move || j.reserve(entry(n, 1)).is_ok())
            })
            .collect::<Vec<_>>();
        assert_eq!(
            threads
                .into_iter()
                .filter_map(|t| t.join().ok())
                .filter(|ok| *ok)
                .count(),
            1
        );
        let text = fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();
        for forbidden in ["password", "secret", "title", "body", "seed"] {
            assert!(!text.contains(forbidden));
        }
        assert!(journal
            .finish(
                &entry(1, 2).wallet,
                &journal.list(&entry(1, 1).wallet).unwrap()[0].message_id,
                Outcome::Rejected
            )
            .is_err());
    }
    #[tokio::test]
    async fn reservation_precedes_network_and_cancellation_survives_restart() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let first = entry(1, 1);
        let operation = record_and_confirm(
            &journal,
            first.clone(),
            async {
                let restarted = MarketJournal::default();
                restarted.init(&dir.0).unwrap();
                assert_eq!(
                    restarted.list(&first.wallet).unwrap()[0].message_id,
                    first.message_id
                );
                std::future::pending::<Result<String, String>>().await
            },
            async { panic!("Cannot observe before send returns") },
        );
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(10), operation)
                .await
                .is_err()
        );
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        // expires_at=1000 is long past; expiry alone never proves non-execution.
        assert!(restarted.ensure_clear(&first.wallet).is_err());
        assert!(record_and_confirm(
            &restarted,
            entry(2, 1),
            async { panic!("A blocked creation must never send") },
            async { panic!("A blocked creation must never observe") }
        )
        .await
        .is_err());
        let unavailable = MarketJournal::default();
        assert!(record_and_confirm(
            &unavailable,
            entry(3, 1),
            async { panic!("An unavailable journal must never send") },
            async { panic!("An unavailable journal must never observe") }
        )
        .await
        .is_err());
    }

    #[tokio::test]
    async fn lost_http_reply_uses_receipt_and_unknown_result_stays_pending() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let first = entry(1, 1);
        let result = record_and_confirm(
            &journal,
            first.clone(),
            async { Err("HTTP timeout".into()) },
            async { Ok(99) },
        )
        .await
        .unwrap();
        assert_eq!(result.1, 99);
        journal.ensure_clear(&first.wallet).unwrap();
        let second = entry(2, 1);
        assert!(record_and_confirm(
            &journal,
            second.clone(),
            async { Ok("accepted".into()) },
            async {
                Err(super::super::creation_receipt::pending_error(
                    &second.message_id,
                ))
            }
        )
        .await
        .is_err());
        assert!(journal.ensure_clear(&first.wallet).is_err());
        journal
            .finish(&second.wallet, &second.message_id, Outcome::Rejected)
            .unwrap();
        journal.ensure_clear(&first.wallet).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn failed_final_write_preserves_pending_receipt() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let first = entry(1, 1);
        let result = record_and_confirm(
            &journal,
            first.clone(),
            async { Ok("accepted".into()) },
            async {
                // Actual filesystem failure after a verified receipt, before final save.
                fs::set_permissions(&dir.0, fs::Permissions::from_mode(0o500)).unwrap();
                Ok(99)
            },
        )
        .await;
        fs::set_permissions(&dir.0, fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result
            .unwrap_err()
            .starts_with(super::super::creation_receipt::PENDING_PREFIX));
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert_eq!(
            restarted.list(&first.wallet).unwrap()[0].outcome,
            Outcome::Pending
        );
        assert!(restarted.ensure_clear(&first.wallet).is_err());
        // A later read-only receipt check can finish the original operation.
        restarted
            .finish(
                &first.wallet,
                &first.message_id,
                Outcome::Created { event_id: 99 },
            )
            .unwrap();
        restarted.ensure_clear(&first.wallet).unwrap();
    }
    #[tokio::test]
    async fn bets_share_creation_lock_and_survive_restart_until_confirmed_or_refunded() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let mut bet = entry(1, 1);
        bet.bet = Some(BetRequest {
            invitation: false,
            event_id: 73,
            outcome_index: 2,
            amount: "9007199254740993".into(),
        });
        assert!(record_and_confirm(
            &journal,
            bet.clone(),
            async { Err("HTTP timeout".into()) },
            async {
                Err(super::super::creation_receipt::pending_error(
                    &bet.message_id,
                ))
            }
        )
        .await
        .is_err());
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert_eq!(
            restarted.list(&bet.wallet).unwrap()[0]
                .bet
                .as_ref()
                .unwrap()
                .amount,
            "9007199254740993"
        );
        assert!(restarted.reserve(entry(2, 1)).is_err());
        assert!(restarted
            .finish(
                &bet.wallet,
                &bet.message_id,
                Outcome::Created { event_id: 73 }
            )
            .is_err());
        assert!(restarted
            .finish(
                &bet.wallet,
                &bet.message_id,
                Outcome::BetPlaced { bet_id: 0 }
            )
            .is_err());
        restarted
            .finish(&bet.wallet, &bet.message_id, Outcome::Refunded)
            .unwrap();
        bet.message_id = format!("{:064x}", 2);
        assert_eq!(
            record_and_confirm(
                &restarted,
                bet.clone(),
                async { Ok("accepted".into()) },
                async { Ok(321) }
            )
            .await
            .unwrap()
            .1,
            321
        );
        assert_eq!(
            restarted.list(&bet.wallet).unwrap()[1].outcome,
            Outcome::BetPlaced { bet_id: 321 }
        );
    }
    #[test]
    fn old_creation_journal_migrates_without_losing_pending_and_invalid_bets_fail_closed() {
        let dir = TestDir::new();
        let first = entry(1, 1);
        let path = dir.0.join("market_creations.v1.json");
        let legacy = serde_json::json!({"version":1,"entries":[first]});
        assert!(legacy["entries"][0].get("bet").is_none());
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        assert!(journal.ensure_clear(&first.wallet).is_err());
        journal
            .finish(
                &first.wallet,
                &first.message_id,
                Outcome::Created { event_id: 73 },
            )
            .unwrap();
        let saved: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(saved["version"], 27);
        assert_eq!(saved["entries"][0]["message_id"], first.message_id);
        let mut invalid = entry(2, 1);
        invalid.bet = Some(BetRequest {
            invitation: false,
            event_id: 73,
            outcome_index: 2,
            amount: "1.1".into(),
        });
        assert!(journal.reserve(invalid).is_err());
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&fs::read(&path).unwrap()).unwrap(),
            saved
        );
    }
    #[tokio::test]
    async fn invitation_persists_and_cannot_be_confused_with_a_public_bet() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let mut invitation = entry(1, 1);
        invitation.bet = Some(BetRequest {
            invitation: true,
            event_id: 73,
            outcome_index: 2,
            amount: "9007199254740993".into(),
        });
        journal.reserve(invitation.clone()).unwrap();
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert!(restarted.ensure_clear(&invitation.wallet).is_err());
        assert!(
            restarted.list(&invitation.wallet).unwrap()[0]
                .bet
                .as_ref()
                .unwrap()
                .invitation
        );
        assert!(restarted
            .finish(
                &invitation.wallet,
                &invitation.message_id,
                Outcome::BetPlaced { bet_id: 321 }
            )
            .is_err());
        restarted
            .finish(
                &invitation.wallet,
                &invitation.message_id,
                Outcome::Refunded,
            )
            .unwrap();
        invitation.message_id = format!("{:064x}", 2);
        record_and_confirm(
            &restarted,
            invitation.clone(),
            async { Ok("accepted".into()) },
            async { Ok(321) },
        )
        .await
        .unwrap();
        assert_eq!(
            restarted.list(&invitation.wallet).unwrap()[1].outcome,
            Outcome::InvitationAccepted { bet_id: 321 }
        );
    }
    #[test]
    fn version_two_bets_keep_their_meaning_without_invitation_field() {
        let dir = TestDir::new();
        let mut legacy = serde_json::to_value(entry(1, 1)).unwrap();
        legacy["bet"] = serde_json::json!({"event_id":73,"outcome_index":2,"amount":"1000001"});
        fs::write(
            dir.0.join("market_creations.v1.json"),
            serde_json::to_vec(&serde_json::json!({"version":2,"entries":[legacy]})).unwrap(),
        )
        .unwrap();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let entry = journal.list(&entry(1, 1).wallet).unwrap().remove(0);
        assert!(!entry.bet.as_ref().unwrap().invitation);
        assert!(journal.ensure_clear(&entry.wallet).is_err());
        journal
            .finish(
                &entry.wallet,
                &entry.message_id,
                Outcome::BetPlaced { bet_id: 321 },
            )
            .unwrap();
    }
    #[tokio::test]
    async fn dispute_restart_blocks_other_sends_and_accepts_only_matching_result() {
        let dir = TestDir::new();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        let mut dispute = entry(1, 1);
        dispute.bet_token = 0;
        dispute.dispute = Some(DisputeRequest {
            event_id: 73,
            private_result: false,
        });
        journal.reserve(dispute.clone()).unwrap();
        let restarted = MarketJournal::default();
        restarted.init(&dir.0).unwrap();
        assert!(restarted.ensure_clear(&dispute.wallet).is_err());
        assert!(restarted.reserve(entry(2, 1)).is_err());
        for wrong in [
            Outcome::Created { event_id: 73 },
            Outcome::Refunded,
            Outcome::DisputeOpened { event_id: 74 },
        ] {
            assert!(restarted
                .finish(&dispute.wallet, &dispute.message_id, wrong)
                .is_err());
        }
        restarted
            .finish(&dispute.wallet, &dispute.message_id, Outcome::Rejected)
            .unwrap();
        dispute.message_id = format!("{:064x}", 2);
        dispute.dispute.as_mut().unwrap().private_result = true;
        record_and_confirm(
            &restarted,
            dispute.clone(),
            async { Ok("accepted".into()) },
            async { Ok(73) },
        )
        .await
        .unwrap();
        assert_eq!(
            restarted.list(&dispute.wallet).unwrap()[1].outcome,
            Outcome::DisputeOpened { event_id: 73 }
        );
    }
    #[test]
    fn legacy_journal_and_dispute_validation_preserve_operation_kind() {
        let dir = TestDir::new();
        let legacy = entry(1, 1);
        let path = dir.0.join("market_creations.v1.json");
        let data = serde_json::json!({"version":3,"entries":[legacy]});
        assert!(data["entries"][0].get("dispute").is_none());
        fs::write(&path, serde_json::to_vec(&data).unwrap()).unwrap();
        let journal = MarketJournal::default();
        journal.init(&dir.0).unwrap();
        assert!(journal.ensure_clear(&legacy.wallet).is_err());
        journal
            .finish(
                &legacy.wallet,
                &legacy.message_id,
                Outcome::Created { event_id: 73 },
            )
            .unwrap();
        let mut invalid = entry(2, 1);
        invalid.dispute = Some(DisputeRequest {
            event_id: 73,
            private_result: false,
        });
        assert!(journal.reserve(invalid.clone()).is_err()); // A dispute cannot attach stake tokens.
        invalid.bet_token = 0;
        invalid.bet = Some(BetRequest {
            event_id: 73,
            outcome_index: 1,
            amount: "1".into(),
            invitation: false,
        });
        assert!(journal.reserve(invalid).is_err());
    }
    #[tokio::test]
    async fn purchase_is_preserved_across_restart_and_cannot_finish_as_a_bet() {
        let dir = TestDir::new(); let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        let mut buy = entry(1, 1);
        buy.purchase = Some(PurchaseRequest { event_id: 73, bet_id: 321, seller: format!("0:{:064x}", 2), price: "9007199254740993".into(), sale_percent: Some(2), fee_recipient: Some(format!("0:{:064x}", 3)) });
        let result = record_and_confirm(&journal, buy.clone(), async { Err("lost response".into()) },
            async { Err(super::super::creation_receipt::pending_error("unknown")) }).await;
        assert!(result.is_err());
        let restarted = MarketJournal::default(); restarted.init(&dir.0).unwrap();
        assert!(restarted.ensure_clear(&buy.wallet).is_err());
        for wrong in [Outcome::BetPlaced {bet_id:321}, Outcome::PositionBought {bet_id:322}, Outcome::Created {event_id:73}] {
            assert!(restarted.finish(&buy.wallet, &buy.message_id, wrong).is_err());
        }
        restarted.finish(&buy.wallet, &buy.message_id, Outcome::Refunded).unwrap();
        buy.message_id = format!("{:064x}", 2);
        record_and_confirm(&restarted, buy.clone(), async {Ok("accepted".into())}, async {Ok(321)}).await.unwrap();
        assert_eq!(restarted.list(&buy.wallet).unwrap()[1].outcome, Outcome::PositionBought {bet_id:321});
        restarted.ensure_clear(&buy.wallet).unwrap();
    }
    #[test]
    fn purchase_commission_terms_survive_restart_and_invalid_terms_block_reservation() {
        let dir = TestDir::new(); let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        let mut buy = entry(1, 1);
        buy.purchase = Some(PurchaseRequest { event_id: 73, bet_id: 321,
            seller: format!("0:{:064x}", 2), price: u128::MAX.to_string(),
            sale_percent: Some(100), fee_recipient: Some(format!("0:{:064x}", 3)) });
        journal.reserve(buy.clone()).unwrap();
        let restarted = MarketJournal::default(); restarted.init(&dir.0).unwrap();
        let saved = restarted.list(&buy.wallet).unwrap();
        assert_eq!(saved[0].purchase.as_ref().unwrap().sale_percent, Some(100));
        assert_eq!(saved[0].purchase.as_ref().unwrap().fee_recipient, buy.purchase.as_ref().unwrap().fee_recipient);
        assert!(restarted.ensure_clear(&buy.wallet).is_err());
        restarted.finish(&buy.wallet, &buy.message_id, Outcome::Refunded).unwrap();
        let mut invalid = buy;
        for (index, case) in ["percent", "recipient", "missing", "legacy"].into_iter().enumerate() {
            invalid.message_id = format!("{:064x}", index + 2);
            let terms = invalid.purchase.as_mut().unwrap();
            terms.sale_percent = Some(2);
            terms.fee_recipient = Some(format!("0:{:064x}", 3));
            match case {
                "percent" => terms.sale_percent = Some(101),
                "recipient" => terms.fee_recipient = Some(format!("0:{:064x}", 0)),
                "legacy" => { terms.sale_percent = None; terms.fee_recipient = None; },
                _ => terms.fee_recipient = None,
            }
            assert!(restarted.reserve(invalid.clone()).is_err(), "{case}");
        }
    }
    #[test]
    fn version_four_disputes_survive_upgrade_and_purchase_validation_is_strict() {
        let dir = TestDir::new(); let mut old = entry(1, 1);
        old.bet_token = 0; old.dispute = Some(DisputeRequest {event_id:73,private_result:false});
        fs::write(dir.0.join("market_creations.v1.json"), serde_json::to_vec(&serde_json::json!({"version":4,"entries":[old]})).unwrap()).unwrap();
        let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        assert!(journal.ensure_clear(&old.wallet).is_err());
        journal.finish(&old.wallet, &old.message_id, Outcome::DisputeOpened {event_id:73}).unwrap();
        let mut buy = entry(2, 1);
        buy.purchase = Some(PurchaseRequest {event_id:73,bet_id:321,seller:format!("0:{:064x}",2),price:"1".into(),sale_percent:Some(2),fee_recipient:Some(format!("0:{:064x}",3))});
        for case in ["self", "zero", "noncanonical", "mixed", "currency"] {
            let mut bad = buy.clone();
            match case {
                "self" => bad.purchase.as_mut().unwrap().seller = bad.wallet.clone(),
                "zero" => bad.purchase.as_mut().unwrap().bet_id = 0,
                "noncanonical" => bad.purchase.as_mut().unwrap().price = "01".into(),
                "mixed" => bad.dispute = old.dispute.clone(),
                _ => bad.bet_token = 0,
            }
            assert!(journal.reserve(bad).is_err(), "{case}");
        }
        journal.reserve(buy).unwrap();
    }

    #[tokio::test]
    async fn claim_preserves_unknown_after_restart_and_distinguishes_zero_from_delivered_money() {
        let dir = TestDir::new(); let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        let mut claim = entry(1,1); claim.claim = Some(ClaimRequest{event_id:73,bet_id:None,expected_amount:None});
        assert!(record_claim(&journal,claim.clone(),async{Err("lost response".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted = MarketJournal::default(); restarted.init(&dir.0).unwrap();
        assert!(restarted.ensure_clear(&claim.wallet).is_err());
        for wrong in [Outcome::Refunded,Outcome::Created{event_id:73},Outcome::PayoutEmpty{event_id:74},Outcome::PayoutReceived{event_id:73,amount:"0".into()}] {
            assert!(restarted.finish(&claim.wallet,&claim.message_id,wrong).is_err());
        }
        restarted.finish(&claim.wallet,&claim.message_id,Outcome::PayoutReceived{event_id:73,amount:"9007199254740993".into()}).unwrap();
        claim.message_id = format!("{:064x}",2);
        assert_eq!(record_claim(&restarted,claim.clone(),async{Ok("accepted".into())},async{Ok(None)}).await.unwrap(),Outcome::PayoutEmpty{event_id:73});
        claim.message_id = format!("{:064x}",3);
        assert_eq!(record_claim(&restarted,claim.clone(),async{Err("lost".into())},async{Ok(Some("7".into()))}).await.unwrap(),Outcome::PayoutReceived{event_id:73,amount:"7".into()});
        restarted.ensure_clear(&claim.wallet).unwrap();
    }
    #[tokio::test]
    async fn claim_cannot_send_if_pending_exists_and_old_purchases_survive_version_six() {
        let dir = TestDir::new(); let mut old = entry(1,1);
        old.purchase = Some(PurchaseRequest{event_id:73,bet_id:321,seller:format!("0:{:064x}",2),price:"1".into(),sale_percent:None,fee_recipient:None});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":5,"entries":[old]})).unwrap()).unwrap();
        let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        let mut claim = entry(2,1); claim.claim = Some(ClaimRequest{event_id:73,bet_id:None,expected_amount:None});
        assert!(record_claim(&journal,claim.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::PositionBought{bet_id:321}).unwrap();
        claim.purchase = old.purchase;
        assert!(journal.reserve(claim.clone()).is_err()); claim.purchase = None;
        assert!(record_claim(&journal,claim.clone(),async{Ok("accepted".into())},async{Err("Execution rejected".into())}).await.is_err());
        assert_eq!(journal.list(&claim.wallet).unwrap()[1].outcome,Outcome::Rejected);
        journal.ensure_clear(&claim.wallet).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn failed_claim_receipt_save_keeps_recoverable_pending_record() {
        use std::os::unix::fs::PermissionsExt;
        let dir = TestDir::new(); let journal = MarketJournal::default(); journal.init(&dir.0).unwrap();
        let mut claim = entry(1,1); claim.claim = Some(ClaimRequest{event_id:73,bet_id:None,expected_amount:None});
        let result = record_claim(&journal,claim.clone(),async{Ok("accepted".into())},async{
            fs::set_permissions(&dir.0,fs::Permissions::from_mode(0o500)).unwrap();
            Ok(Some("9007199254740993".into()))
        }).await;
        fs::set_permissions(&dir.0,fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.unwrap_err().starts_with(super::super::creation_receipt::PENDING_PREFIX));
        let restarted = MarketJournal::default(); restarted.init(&dir.0).unwrap();
        assert_eq!(restarted.list(&claim.wallet).unwrap()[0].outcome,Outcome::Pending);
        assert!(restarted.ensure_clear(&claim.wallet).is_err());
        restarted.finish(&claim.wallet,&claim.message_id,Outcome::PayoutReceived{event_id:73,amount:"9007199254740993".into()}).unwrap();
        restarted.ensure_clear(&claim.wallet).unwrap();
    }

    #[test]
    fn version_six_claims_keep_legacy_meaning_and_position_claim_binds_exact_amount() {
        let dir=TestDir::new();let mut old=entry(1,1);old.claim=Some(ClaimRequest{event_id:73,bet_id:None,expected_amount:None});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":6,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        assert!(journal.ensure_clear(&old.wallet).is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::PayoutReceived{event_id:73,amount:"7".into()}).unwrap();
        let mut next=entry(2,1);next.claim=Some(ClaimRequest{event_id:73,bet_id:Some(321),expected_amount:Some("9".into())});
        let mut bad=next.clone();bad.claim.as_mut().unwrap().expected_amount=None;assert!(journal.reserve(bad).is_err());
        journal.reserve(next.clone()).unwrap();
        assert!(journal.finish(&next.wallet,&next.message_id,Outcome::PayoutReceived{event_id:73,amount:"8".into()}).is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();
        assert_eq!(restarted.list(&next.wallet).unwrap()[1].claim.as_ref().unwrap().bet_id,Some(321));
        restarted.finish(&next.wallet,&next.message_id,Outcome::PayoutEmpty{event_id:73}).unwrap();
    }

    #[tokio::test]
    async fn settlement_journal_upgrades_v7_and_keeps_unknown_locked_after_restart() {
        let dir=TestDir::new();let mut old=entry(1,1);
        old.claim=Some(ClaimRequest{event_id:73,bet_id:Some(1),expected_amount:Some("7".into())});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":7,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut batch=entry(2,1);batch.settlement=Some(SettlementRequest{event_id:73,start_index:10,total:20});
        assert!(record_progress(&journal,batch.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::PayoutEmpty{event_id:73}).unwrap();
        assert!(record_progress(&journal,batch.clone(),async{Err("lost response".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&batch.wallet).is_err());
        for wrong in [Outcome::PayoutEmpty{event_id:73},Outcome::SettlementUnchanged{event_id:74},
            Outcome::SettlementAdvanced{event_id:73,next_index:10,total:20},Outcome::SettlementAdvanced{event_id:73,next_index:21,total:20}] {
            assert!(restarted.finish(&batch.wallet,&batch.message_id,wrong).is_err());
        }
        restarted.finish(&batch.wallet,&batch.message_id,Outcome::SettlementAdvanced{event_id:73,next_index:20,total:20}).unwrap();
        batch.message_id=format!("{:064x}",3);
        assert_eq!(record_progress(&restarted,batch.clone(),async{Err("lost response".into())},async{Ok(Outcome::SettlementUnchanged{event_id:73})}).await.unwrap(),Outcome::SettlementUnchanged{event_id:73});
        restarted.ensure_clear(&batch.wallet).unwrap();
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn failed_settlement_result_save_keeps_pending_for_recovery() {
        use std::os::unix::fs::PermissionsExt;
        let dir=TestDir::new();let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut batch=entry(1,1);batch.settlement=Some(SettlementRequest{event_id:73,start_index:0,total:20});
        let result=record_progress(&journal,batch.clone(),async{Ok("accepted".into())},async{
            fs::set_permissions(&dir.0,fs::Permissions::from_mode(0o500)).unwrap();
            Ok(Outcome::SettlementAdvanced{event_id:73,next_index:10,total:20})
        }).await;
        fs::set_permissions(&dir.0,fs::Permissions::from_mode(0o700)).unwrap();
        assert!(result.unwrap_err().starts_with(super::super::creation_receipt::PENDING_PREFIX));
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();
        assert_eq!(restarted.list(&batch.wallet).unwrap()[0].outcome,Outcome::Pending);
        assert!(restarted.ensure_clear(&batch.wallet).is_err());
    }

    #[tokio::test]
    async fn finalization_preserves_v8_history_unknown_lock_and_distinct_terminal_results() {
        let dir=TestDir::new();let mut old=entry(1,1);
        old.settlement=Some(SettlementRequest{event_id:73,start_index:0,total:20});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":8,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut finalization=entry(2,1);finalization.finalization=Some(FinalizationRequest{event_id:73,winner:1});
        assert!(record_progress(&journal,finalization.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::SettlementUnchanged{event_id:73}).unwrap();
        assert!(record_progress(&journal,finalization.clone(),async{Err("lost response".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&finalization.wallet).is_err());
        for wrong in [Outcome::PayoutEmpty{event_id:73},Outcome::FinalizationUnchanged{event_id:74},Outcome::EventFinalized{event_id:74,cancelled:false}] {
            assert!(restarted.finish(&finalization.wallet,&finalization.message_id,wrong).is_err());
        }
        restarted.finish(&finalization.wallet,&finalization.message_id,Outcome::EventFinalized{event_id:73,cancelled:false}).unwrap();
        for (id,result) in [(3,Outcome::FinalizationUnchanged{event_id:73}),(4,Outcome::EventFinalized{event_id:73,cancelled:true})] {
            finalization.message_id=format!("{id:064x}");
            assert_eq!(record_progress(&restarted,finalization.clone(),async{Err("lost response".into())},async{Ok(result.clone())}).await.unwrap(),result);
        }
        restarted.ensure_clear(&finalization.wallet).unwrap();
        let mut bad=finalization.clone();bad.outcome=Outcome::Pending;bad.settlement=old.settlement;
        assert!(restarted.reserve(bad).is_err());
    }

    #[tokio::test]
    async fn timeout_keeps_v9_history_and_requires_its_original_refund_mode_after_restart() {
        let dir=TestDir::new();let mut old=entry(1,1);
        old.finalization=Some(FinalizationRequest{event_id:73,winner:1});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":9,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut timeout=entry(2,1);timeout.timeout=Some(TimeoutRequest{event_id:73,refund_mode:1});
        assert!(record_progress(&journal,timeout.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::FinalizationUnchanged{event_id:73}).unwrap();
        assert!(record_progress(&journal,timeout.clone(),async{Err("lost response".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&timeout.wallet).is_err());
        for wrong in [Outcome::PayoutEmpty{event_id:73},Outcome::TimeoutApplied{event_id:74,refund_mode:1},Outcome::TimeoutApplied{event_id:73,refund_mode:4}] {
            assert!(restarted.finish(&timeout.wallet,&timeout.message_id,wrong).is_err());
        }
        restarted.finish(&timeout.wallet,&timeout.message_id,Outcome::TimeoutApplied{event_id:73,refund_mode:1}).unwrap();
        timeout.message_id=format!("{:064x}",3);timeout.timeout.as_mut().unwrap().refund_mode=4;
        let result=Outcome::TimeoutApplied{event_id:73,refund_mode:4};
        assert_eq!(record_progress(&restarted,timeout.clone(),async{Err("lost response".into())},async{Ok(result.clone())}).await.unwrap(),result);
        restarted.ensure_clear(&timeout.wallet).unwrap();
        timeout.message_id=format!("{:064x}",4);timeout.timeout.as_mut().unwrap().refund_mode=3;
        assert!(restarted.reserve(timeout).is_err());
    }

    #[tokio::test]
    async fn announcement_keeps_v10_history_and_binds_winner_after_restart() {
        let dir=TestDir::new();let mut old=entry(1,1);old.timeout=Some(TimeoutRequest{event_id:73,refund_mode:1});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":10,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut request=entry(2,1);request.resolution=Some(ResolutionRequest{event_id:73,winner:2});
        assert!(record_progress(&journal,request.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::TimeoutApplied{event_id:73,refund_mode:1}).unwrap();
        assert!(record_progress(&journal,request.clone(),async{Err("lost response".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&request.wallet).is_err());
        for wrong in [Outcome::ResultAnnounced{event_id:73,winner:1,cooling_end:900},Outcome::ResultAnnounced{event_id:73,winner:2,cooling_end:0},
            Outcome::ResolutionCancelled{event_id:73,refund_mode:4},Outcome::ResolutionUnchanged{event_id:74},Outcome::TimeoutApplied{event_id:73,refund_mode:1}] {
            assert!(restarted.finish(&request.wallet,&request.message_id,wrong).is_err());
        }
        restarted.finish(&request.wallet,&request.message_id,Outcome::ResultAnnounced{event_id:73,winner:2,cooling_end:900}).unwrap();
        for (id,result) in [(3,Outcome::ResolutionCancelled{event_id:73,refund_mode:6}),(4,Outcome::ResolutionUnchanged{event_id:73})] {
            request.message_id=format!("{id:064x}");
            assert_eq!(record_progress(&restarted,request.clone(),async{Err("lost response".into())},async{Ok(result.clone())}).await.unwrap(),result);
        }
        restarted.ensure_clear(&request.wallet).unwrap();
    }

    #[tokio::test]
    async fn cancellation_preserves_v11_pending_history_and_unknown_delivery_after_restart() {
        let dir=TestDir::new();let mut old=entry(1,1);old.resolution=Some(ResolutionRequest{event_id:73,winner:1});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":11,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut request=entry(2,1);request.cancellation=Some(CancellationRequest{event_id:73,refund_mode:3});
        assert!(record_progress(&journal,request.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::ResultAnnounced{event_id:73,winner:1,cooling_end:900}).unwrap();
        assert!(record_progress(&journal,request.clone(),async{Err("lost HTTP".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&request.wallet).is_err());
        for wrong in [Outcome::CancellationApplied{event_id:73,refund_mode:4},Outcome::CancellationApplied{event_id:74,refund_mode:3},
            Outcome::CancellationUnchanged{event_id:74},Outcome::ResolutionCancelled{event_id:73,refund_mode:1}] {
            assert!(restarted.finish(&request.wallet,&request.message_id,wrong).is_err());
        }
        restarted.finish(&request.wallet,&request.message_id,Outcome::CancellationApplied{event_id:73,refund_mode:3}).unwrap();
        for (id,result) in [(3,Outcome::CancellationApplied{event_id:73,refund_mode:1}),(4,Outcome::CancellationUnchanged{event_id:73})] {
            request.message_id=format!("{id:064x}");
            assert_eq!(record_progress(&restarted,request.clone(),async{Err("lost HTTP".into())},async{Ok(result.clone())}).await.unwrap(),result);
        }
        let mut invalid=request;invalid.message_id=format!("{:064x}",5);invalid.resolution=Some(ResolutionRequest{event_id:73,winner:1});
        assert!(restarted.reserve(invalid).is_err());restarted.ensure_clear(&old.wallet).unwrap();
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();
        assert_eq!(saved["version"],27);
    }

    #[test]
    fn observed_cancel_preserves_history_and_releases_the_shared_wallet_guard() {
        let dir=TestDir::new();let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut request=entry(1,1);request.cancellation=Some(CancellationRequest{event_id:73,refund_mode:3});
        journal.reserve(request.clone()).unwrap();
        assert!(journal.exchange_state(&request.wallet).unwrap().blocked);
        assert!(journal.finish(&request.wallet,&request.message_id,Outcome::CancellationObserved{event_id:74,refund_mode:3}).is_err());
        journal.finish(&request.wallet,&request.message_id,Outcome::CancellationObserved{event_id:73,refund_mode:3}).unwrap();
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();
        restarted.ensure_clear(&request.wallet).unwrap();
        assert!(!restarted.exchange_state(&request.wallet).unwrap().blocked);
        assert_eq!(restarted.list(&request.wallet).unwrap().len(),1);
    }

    #[tokio::test]
    async fn private_result_keeps_v12_pending_history_and_recovers_both_actions_after_restart() {
        let dir=TestDir::new();let mut old=entry(1,1);old.cancellation=Some(CancellationRequest{event_id:73,refund_mode:3});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":12,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut request=entry(2,1);request.private_result=Some(PrivateResultRequest{event_id:73,winner:2,confirm:false});
        assert!(record_progress(&journal,request.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::CancellationApplied{event_id:73,refund_mode:3}).unwrap();
        for confirm in [false,true] {
            request.message_id=format!("{:064x}",if confirm{3}else{2});request.private_result.as_mut().unwrap().confirm=confirm;
            assert!(record_progress(&journal,request.clone(),async{Err("lost HTTP".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
            let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&request.wallet).is_err());
            for wrong in [Outcome::PrivateResultProposed{event_id:73,winner:1},Outcome::PrivateResultCooling{event_id:73,winner:2,cooling_end:0},
                Outcome::PrivateResultCancelled{event_id:73,refund_mode:4},Outcome::PrivateResultUnchanged{event_id:74},
                if confirm{Outcome::PrivateResultProposed{event_id:73,winner:2}}else{Outcome::PrivateResultResolved{event_id:73,winner:2}}] {
                assert!(restarted.finish(&request.wallet,&request.message_id,wrong).is_err());
            }
            let result=if confirm{Outcome::PrivateResultCooling{event_id:73,winner:2,cooling_end:900}}else{Outcome::PrivateResultProposed{event_id:73,winner:2}};
            restarted.finish(&request.wallet,&request.message_id,result).unwrap();
        }
        for (id,result) in [(4,Outcome::PrivateResultResolved{event_id:73,winner:2}),
            (5,Outcome::PrivateResultCancelled{event_id:73,refund_mode:1}),(6,Outcome::PrivateResultUnchanged{event_id:73})] {
            request.message_id=format!("{id:064x}");
            assert_eq!(record_progress(&journal,request.clone(),async{Err("lost HTTP".into())},async{Ok(result.clone())}).await.unwrap(),result);
        }
        journal.ensure_clear(&request.wallet).unwrap();
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();assert_eq!(saved["version"],27);
    }

    #[tokio::test]
    async fn invitation_decline_keeps_v13_pending_history_and_never_turns_cancellation_into_a_refund() {
        let dir=TestDir::new();let mut old=entry(1,1);old.private_result=Some(PrivateResultRequest{event_id:73,winner:1,confirm:false});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":13,"entries":[old]})).unwrap()).unwrap();
        let journal=MarketJournal::default();journal.init(&dir.0).unwrap();
        let mut request=entry(2,1);request.invitation_rejection=Some(InvitationRejectionRequest{event_id:74});
        assert!(record_progress(&journal,request.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.finish(&old.wallet,&old.message_id,Outcome::PrivateResultProposed{event_id:73,winner:1}).unwrap();
        assert!(record_progress(&journal,request.clone(),async{Err("lost HTTP".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&request.wallet).is_err());
        for wrong in [Outcome::InvitationDeclined{event_id:73},Outcome::Refunded,Outcome::CancellationApplied{event_id:74,refund_mode:4}] {
            assert!(restarted.finish(&request.wallet,&request.message_id,wrong).is_err());
        }
        restarted.finish(&request.wallet,&request.message_id,Outcome::InvitationDeclined{event_id:74}).unwrap();
        request.message_id=format!("{:064x}",3);
        assert_eq!(record_progress(&restarted,request.clone(),async{Err("lost HTTP".into())},async{Ok(Outcome::InvitationDeclined{event_id:74})}).await.unwrap(),Outcome::InvitationDeclined{event_id:74});
        let mut invalid=request;invalid.message_id=format!("{:064x}",4);invalid.private_result=old.private_result;
        assert!(restarted.reserve(invalid).is_err());restarted.ensure_clear(&old.wallet).unwrap();
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();assert_eq!(saved["version"],27);
    }

    #[tokio::test]
    async fn publication_journal_survives_lost_response_and_restart_without_resending() {
        let dir=TestDir::new();let journal=MarketJournal::default();
        let mut r=entry(2,1);r.publication=Some(PublicationRequest{event_id:73,amount:"9007199254740993".into()});
        assert!(record_progress(&journal,r.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.init(&dir.0).unwrap();
        assert!(record_progress(&journal,r.clone(),async{Err("lost HTTP".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&r.wallet).is_err());
        for wrong in [Outcome::PublicationApproved{event_id:74,published:true},Outcome::PublicationRefunded{event_id:73,amount:"1".into()},Outcome::Refunded] {
            assert!(restarted.finish(&r.wallet,&r.message_id,wrong).is_err());assert!(restarted.ensure_clear(&r.wallet).is_err());
        }
        restarted.finish(&r.wallet,&r.message_id,Outcome::PublicationApproved{event_id:73,published:false}).unwrap();
        for outcome in [Outcome::PublicationApproved{event_id:73,published:true},Outcome::PublicationRefunded{event_id:73,amount:"9007199254740993".into()}] {
            r.message_id=format!("{:064x}",r.created_at+20);r.created_at+=1;
            assert_eq!(record_progress(&restarted,r.clone(),async{Err("lost HTTP".into())},async{Ok(outcome.clone())}).await.unwrap(),outcome);
        }
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();assert_eq!(saved["version"],27);
    }
    #[test]
    fn publication_journal_rejects_mixed_requests_invalid_amounts_and_orphaned_outcomes() {
        let mut r=entry(1,1);r.publication=Some(PublicationRequest{event_id:73,amount:"10".into()});assert!(valid_operation(&r));
        for amount in ["0","-1","01","1.5","340282366920938463463374607431768211456"] {
            let mut bad=r.clone();bad.publication.as_mut().unwrap().amount=amount.into();assert!(!valid_operation(&bad));
        }
        let mut bad=r.clone();bad.invitation_rejection=Some(InvitationRejectionRequest{event_id:73});assert!(!valid_operation(&bad));
        let mut bad=r.clone();bad.publication.as_mut().unwrap().event_id=0;assert!(!valid_operation(&bad));
        let mut bad=entry(1,1);bad.outcome=Outcome::PublicationApproved{event_id:73,published:false};assert!(!valid_operation(&bad));
    }

    #[tokio::test]
    async fn seller_journal_saves_before_send_and_survives_restart_with_exact_action_result() {
        let dir=TestDir::new();let journal=MarketJournal::default();let mut r=entry(2,1);
        r.listing=Some(ListingRequest{event_id:73,bet_id:321,action:ListingAction::Edit,price:"9007199254740993".into(),fee:"0".into(),fee_recipient:String::new()});
        assert!(record_progress(&journal,r.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.init(&dir.0).unwrap();
        assert!(record_progress(&journal,r.clone(),async{Err("lost HTTP".into())},async{Err(super::super::creation_receipt::pending_error("unknown"))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&r.wallet).is_err());
        for bad in [Outcome::ListingChanged{event_id:73,bet_id:322,action:ListingAction::Edit,price:"9007199254740993".into()},
            Outcome::ListingChanged{event_id:73,bet_id:321,action:ListingAction::Create,price:"9007199254740993".into()},
            Outcome::ListingChanged{event_id:73,bet_id:321,action:ListingAction::Edit,price:"1".into()},Outcome::ListingUnchanged{event_id:73,bet_id:321}] {
            assert!(restarted.finish(&r.wallet,&r.message_id,bad).is_err());assert!(restarted.ensure_clear(&r.wallet).is_err());
        }
        restarted.finish(&r.wallet,&r.message_id,Outcome::ListingChanged{event_id:73,bet_id:321,action:ListingAction::Edit,price:"9007199254740993".into()}).unwrap();
        restarted.ensure_clear(&r.wallet).unwrap();
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();assert_eq!(saved["version"],27);
    }
    #[test]
    fn seller_journal_rejects_mixed_requests_invalid_price_fee_and_orphaned_outcomes() {
        let mut r=entry(1,1);r.listing=Some(ListingRequest{event_id:73,bet_id:321,action:ListingAction::Create,price:"10".into(),fee:"0".into(),fee_recipient:String::new()});
        assert!(valid_operation(&r));
        for price in ["0","01","-1","1.2"] {let mut bad=r.clone();bad.listing.as_mut().unwrap().price=price.into();assert!(!valid_operation(&bad));}
        let mut bad=r.clone();bad.publication=Some(PublicationRequest{event_id:73,amount:"10".into()});assert!(!valid_operation(&bad));
        let mut bad=r.clone();bad.listing.as_mut().unwrap().fee="1".into();assert!(!valid_operation(&bad));
        let mut bad=entry(1,1);bad.outcome=Outcome::ListingUnchanged{event_id:73,bet_id:321};assert!(!valid_operation(&bad));
        for action in [ListingAction::Edit,ListingAction::Cancel] {let mut bad=r.clone();let req=bad.listing.as_mut().unwrap();req.action=action;req.fee="1".into();req.fee_recipient=r.wallet.clone();assert!(!valid_operation(&bad));}
    }

    fn admin_entry(n:u8)->MarketOperation {
        let mut r=entry(n,1);r.wallet=crate::blockchain::PM_ADDRESS.into();r.deadline=0;
        r.admin=Some(AdminRequest{event_id:73,refund_all:false,pay_winners:false,freeze_payouts:true,
            winner:0,reviewed_status:7,body_hash:"a".repeat(64),comment_hash:"b".repeat(64)});r
    }
    #[tokio::test]
    async fn admin_receipt_is_saved_before_send_and_blocks_after_restart_without_keys_or_comments() {
        let dir=TestDir::new();let journal=MarketJournal::default();let r=admin_entry(1);
        assert!(record_progress(&journal,r.clone(),async{panic!("must not send")},async{panic!("must not observe")}).await.is_err());
        journal.init(&dir.0).unwrap();
        let result=record_progress(&journal,r.clone(),async{
            assert!(journal.ensure_clear(&r.wallet).is_err());
            let saved=fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();
            for forbidden in ["seckey","pubkey","comment\"","payload","signature","title"] {assert!(!saved.contains(forbidden));}
            Err("lost transport response".into())
        },async{Err(super::super::creation_receipt::pending_error(&r.message_id))}).await;
        assert!(result.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();
        assert!(restarted.ensure_clear(&r.wallet).is_err());
        assert!(record_progress(&restarted,admin_entry(2),async{panic!("must not resend")},async{panic!("must not observe")}).await.is_err());
        // Participant wallets remain independent of the direct PM administrative lock.
        restarted.reserve(entry(3,2)).unwrap();
        for wrong in [Outcome::AdminDecisionUnchanged{event_id:74},Outcome::Created{event_id:73},
            Outcome::AdminDecisionApplied{event_id:73,refund_all:false,pay_winners:true,freeze_payouts:false,winner:1},
            Outcome::AdminDecisionSuperseded{event_id:73,cancelled:true,winner:0}] {
            assert!(restarted.finish(&r.wallet,&r.message_id,wrong).is_err());assert!(restarted.ensure_clear(&r.wallet).is_err());
        }
        restarted.finish(&r.wallet,&r.message_id,Outcome::AdminDecisionApplied{event_id:73,refund_all:false,
            pay_winners:false,freeze_payouts:true,winner:0}).unwrap();restarted.ensure_clear(&r.wallet).unwrap();
        assert!(restarted.finish(&r.wallet,&r.message_id,Outcome::AdminDecisionUnchanged{event_id:73}).is_err());
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();
        assert_eq!(saved["version"],27);
    }
    #[tokio::test]
    async fn admin_lost_send_response_can_confirm_and_legacy_v17_operations_keep_meaning() {
        let dir=TestDir::new();let journal=MarketJournal::default();
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":17,"entries":[entry(10,2)]})).unwrap()).unwrap();
        journal.init(&dir.0).unwrap();let r=admin_entry(1);
        let outcome=Outcome::AdminDecisionUnchanged{event_id:73};
        assert_eq!(record_progress(&journal,r.clone(),async{Err("lost transport response".into())},async{Ok(outcome.clone())}).await.unwrap(),outcome);
        assert!(journal.ensure_clear(&entry(10,2).wallet).is_err());journal.ensure_clear(&r.wallet).unwrap();
        let mut invalid=admin_entry(2);invalid.admin.as_mut().unwrap().reviewed_status=4;
        assert!(record_progress(&journal,invalid.clone(),async{Ok("accepted".into())},async{Ok(Outcome::AdminDecisionSuperseded{event_id:73,cancelled:false,winner:1})}).await.unwrap_err().starts_with(super::super::creation_receipt::PENDING_PREFIX));
        assert!(journal.ensure_clear(&invalid.wallet).is_err());
    }
    #[test]
    fn admin_journal_rejects_mixed_requests_invalid_choices_hashes_and_orphan_results() {
        let r=admin_entry(1);assert!(valid_operation(&r));
        for case in 0..9 {
            let mut bad=r.clone();match case {
                0=>bad.bet=Some(BetRequest{event_id:73,outcome_index:1,amount:"1".into(),invitation:false}),
                1=>bad.admin.as_mut().unwrap().event_id=0,
                2=>bad.admin.as_mut().unwrap().body_hash="broken".into(),
                3=>bad.admin.as_mut().unwrap().comment_hash="broken".into(),
                4=>bad.admin.as_mut().unwrap().reviewed_status=5,
                5=>bad.admin.as_mut().unwrap().refund_all=true,
                6=>{let a=bad.admin.as_mut().unwrap();a.freeze_payouts=false;a.pay_winners=true;a.winner=0;},
                7=>bad.wallet=entry(1,1).wallet,
                _=>{bad.admin=None;bad.outcome=Outcome::AdminDecisionUnchanged{event_id:73};},
            };assert!(!valid_operation(&bad),"case {case}");
        }
    }

    #[tokio::test]
    async fn dispute_timeout_keeps_v18_requests_and_recovers_mode_two_without_resending() {
        let dir=TestDir::new();let journal=MarketJournal::default();let mut old=entry(10,2);
        old.timeout=Some(TimeoutRequest{event_id:73,refund_mode:1});
        fs::write(dir.0.join("market_creations.v1.json"),serde_json::to_vec(&serde_json::json!({"version":18,"entries":[old.clone()]})).unwrap()).unwrap();
        journal.init(&dir.0).unwrap();let mut r=entry(1,1);r.timeout=Some(TimeoutRequest{event_id:73,refund_mode:2});
        assert!(record_progress(&journal,r.clone(),async{
            assert!(journal.ensure_clear(&r.wallet).is_err());Err("response lost".into())
        },async{Err(super::super::creation_receipt::pending_error(&r.message_id))}).await.is_err());
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();assert!(restarted.ensure_clear(&r.wallet).is_err());
        assert!(record_progress(&restarted,r.clone(),async{panic!("must not resend")},async{panic!("must not observe")}).await.is_err());
        for wrong in [Outcome::TimeoutApplied{event_id:74,refund_mode:2},Outcome::TimeoutApplied{event_id:73,refund_mode:1},Outcome::TimeoutUnchanged{event_id:74}] {
            assert!(restarted.finish(&r.wallet,&r.message_id,wrong).is_err());assert!(restarted.ensure_clear(&r.wallet).is_err());
        }
        assert!(restarted.finish(&old.wallet,&old.message_id,Outcome::TimeoutUnchanged{event_id:73}).is_err());
        restarted.finish(&r.wallet,&r.message_id,Outcome::TimeoutUnchanged{event_id:73}).unwrap();
        restarted.ensure_clear(&r.wallet).unwrap();assert!(restarted.ensure_clear(&old.wallet).is_err());
        r.message_id=format!("{:064x}",2);
        let result=Outcome::TimeoutApplied{event_id:73,refund_mode:2};
        assert_eq!(record_progress(&restarted,r,async{Err("lost response".into())},async{Ok(result.clone())}).await.unwrap(),result);
        let saved:serde_json::Value=serde_json::from_slice(&fs::read(dir.0.join("market_creations.v1.json")).unwrap()).unwrap();assert_eq!(saved["version"],27);
        let mut orphan=entry(3,1);orphan.outcome=Outcome::TimeoutUnchanged{event_id:73};assert!(!valid_operation(&orphan));
    }

    fn transfer(n:u8,wallet:u8)->crate::blockchain::wallet_transfer::TransferOperation {
        use crate::blockchain::wallet_transfer::*;
        let address=format!("0:{wallet:064x}");let dest=format!("0:{}","b".repeat(64));
        TransferOperation{message_id:format!("{n:064x}"),body_hash:"a".repeat(64),signer:"c".repeat(64),wallet:address,recipients:vec![dest.clone()],token:"USDC".into(),amount_each_nano:"1".into(),batch_mode:false,expires_at:2000000000,created_at:123,execution:None,progress:vec![RecipientProgress{address:dest,message_id:None,status:DeliveryStatus::Pending}],outcome:TransferOutcome::Pending}
    }
    #[tokio::test]
    async fn transfer_persists_before_send_and_survives_lost_reply_and_restart() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let e=transfer(201,1);
        crate::blockchain::wallet_transfer::record(&j,e.clone(),async{assert!(j.ensure_clear(&e.wallet).is_err());Err("lost reply".into())}).await.unwrap();
        let restart=MarketJournal::default();restart.init(&dir.0).unwrap();assert!(restart.transfer_state(&e.wallet).unwrap().blocked);assert!(restart.reserve(entry(2,1)).is_err());assert!(restart.reserve_transfer(transfer(202,1)).is_err());
        assert!(!restart.transfer_state(&entry(1,2).wallet).unwrap().blocked);
        let text=fs::read_to_string(dir.0.join("market_creations.v1.json")).unwrap();assert!(text.contains("\"version\":27"));for secret in ["password","seed","secret","body_boc"]{assert!(!text.contains(secret));}
        let mut sent=false;assert!(crate::blockchain::wallet_transfer::record(&MarketJournal::default(),e,async{sent=true;Ok("sent".into())}).await.is_err());assert!(!sent);
    }
    #[test]
    fn transfer_and_market_share_atomic_reservation_and_preparation_lock() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let wallet=entry(1,1).wallet;
        {let _guard=j.begin_transfer(&wallet).unwrap();assert!(j.begin_transfer(&wallet).is_err());assert!(j.reserve(entry(2,1)).is_err());assert!(j.transfer_state(&wallet).unwrap().blocked);}
        assert!(!j.transfer_state(&wallet).unwrap().blocked);j.reserve(entry(2,1)).unwrap();assert!(j.begin_transfer(&wallet).is_err());assert!(j.reserve_transfer(transfer(201,1)).is_err());
        j.finish(&wallet,&entry(2,1).message_id,Outcome::Rejected).unwrap();
        let successes=std::thread::scope(|scope|{(1..=8).map(|n|{let j=&j;scope.spawn(move||if n%2==0{j.reserve(entry(n,1)).is_ok()}else{j.reserve_transfer(transfer(n,1)).is_ok()})}).collect::<Vec<_>>().into_iter().map(|h|h.join().unwrap()).filter(|v|*v).count()});assert_eq!(successes,1);
    }
    #[test]
    fn transfer_proof_updates_are_monotonic_and_release_after_verified_source_execution() {
        use crate::blockchain::wallet_transfer::*;
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let mut e=transfer(201,1);j.reserve_transfer(e.clone()).unwrap();
        e.execution=Some(true);e.progress[0].message_id=Some("d".repeat(64));j.update_transfer(e.clone()).unwrap();assert!(!j.transfer_state(&e.wallet).unwrap().blocked);j.ensure_clear(&e.wallet).unwrap();
        let mut wrong=e.clone();wrong.amount_each_nano="2".into();assert!(j.update_transfer(wrong).is_err());
        e.progress[0].status=DeliveryStatus::Credited;e.outcome=TransferOutcome::Delivered;j.update_transfer(e.clone()).unwrap();assert!(!j.transfer_state(&e.wallet).unwrap().blocked);
        let mut regression=e.clone();regression.execution=Some(false);assert!(j.update_transfer(regression).is_err());j.update_transfer(e.clone()).unwrap();j.reserve_transfer(transfer(202,1)).unwrap();
    }
    #[test]
    fn recipient_delivery_does_not_hold_the_wallet_lock_across_restart_or_another_transfer() {
        use crate::blockchain::wallet_transfer::*;
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let mut first=transfer(201,1);
        j.reserve_transfer(first.clone()).unwrap();assert!(j.ensure_clear(&first.wallet).is_err());
        first.execution=Some(true);first.progress[0].message_id=Some("d".repeat(64));j.update_transfer(first.clone()).unwrap();
        j.ensure_clear(&first.wallet).unwrap();let mut next=transfer(202,1);j.reserve_transfer(next.clone()).unwrap();
        let restarted=MarketJournal::default();restarted.init(&dir.0).unwrap();let state=restarted.transfer_state(&first.wallet).unwrap();
        assert_eq!(state.entries.len(),2);assert!(state.blocked);assert_eq!(state.entries[0].outcome,TransferOutcome::Pending);
        next.execution=Some(false);next.outcome=TransferOutcome::Rejected;next.progress[0].status=DeliveryStatus::NotSent;
        restarted.update_transfer(next).unwrap();restarted.ensure_clear(&first.wallet).unwrap();
        assert!(!restarted.transfer_state(&first.wallet).unwrap().blocked);
    }
    #[tokio::test]
    async fn durable_intent_supersedes_preparation_lock_before_the_http_reply(){
        use crate::blockchain::wallet_transfer::*;
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let e=transfer(201,1);
        let preparation=j.begin_transfer(&e.wallet).unwrap();let mut proof=e.clone();
        record(&j,e.clone(),async{
            drop(preparation);
            // Persistence precedes transport: unknown execution still blocks.
            assert!(j.ensure_clear(&e.wallet).is_err());assert_eq!(j.transfer_state(&e.wallet).unwrap().entries.len(),1);
            // Independent recovery can prove execution before HTTP returns.
            proof.execution=Some(true);proof.progress[0].message_id=Some("d".repeat(64));j.update_transfer(proof).unwrap();
            j.ensure_clear(&e.wallet).unwrap();let next=j.begin_transfer(&e.wallet).unwrap();drop(next);
            Ok("late HTTP reply".into())
        }).await.unwrap();
        j.ensure_clear(&e.wallet).unwrap();
    }
    #[tokio::test]
    async fn verified_transfer_returns_without_waiting_for_a_hung_transport() {
        use crate::blockchain::wallet_transfer::*;
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let e=transfer(201,1);
        let mut proof=e.clone();proof.execution=Some(true);proof.progress[0].message_id=Some("d".repeat(64));
        proof.progress[0].status=DeliveryStatus::Credited;proof.outcome=TransferOutcome::Delivered;
        let result=tokio::time::timeout(std::time::Duration::from_secs(2),record(&j,e,async {
            j.update_transfer(proof.clone()).unwrap();
            std::future::pending::<Result<String,String>>().await
        })).await.expect("verified receipt must release the command even if HTTP never returns").unwrap();
        assert_eq!(result,proof);j.ensure_clear(&result.wallet).unwrap();
    }
    #[test]
    fn transfer_migrations_and_corruption_preserve_original_data() {
        for version in 1..=22{let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");fs::write(&path,serde_json::to_vec(&serde_json::json!({"version":version,"entries":[]})).unwrap()).unwrap();let j=MarketJournal::default();j.init(&dir.0).unwrap();j.reserve_transfer(transfer(201,1)).unwrap();assert!(j.transfer_state(&entry(1,1).wallet).unwrap().blocked);}
        for change in 0..5{let dir=TestDir::new();let path=dir.0.join("market_creations.v1.json");let mut e=transfer(201,1);match change{0=>e.amount_each_nano="01".into(),1=>e.progress[0].address=entry(1,2).wallet,2=>e.outcome=crate::blockchain::wallet_transfer::TransferOutcome::Delivered,3=>e.recipients.push(e.recipients[0].clone()),_=>e.body_hash="bad".into()};let bytes=serde_json::to_vec(&serde_json::json!({"version":23,"entries":[],"transfer_entries":[e]})).unwrap();fs::write(&path,&bytes).unwrap();let j=MarketJournal::default();assert!(j.init(&dir.0).is_err());assert_eq!(fs::read(&path).unwrap(),bytes);}
    }
    #[test]
    fn failed_transfer_write_never_changes_existing_journal() {
        let dir=TestDir::new();let j=MarketJournal::default();j.init(&dir.0).unwrap();let path=dir.0.join("market_creations.v1.json");let before=fs::read(&path).unwrap();
        fs::remove_file(&path).unwrap();fs::create_dir(&path).unwrap();assert!(j.reserve_transfer(transfer(201,1)).is_err());fs::remove_dir(&path).unwrap();fs::write(&path,&before).unwrap();assert!(!j.transfer_state(&entry(1,1).wallet).unwrap().blocked);
    }

}
