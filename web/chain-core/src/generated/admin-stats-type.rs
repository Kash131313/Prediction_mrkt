#[derive(Serialize)]
pub struct PlatformStats {
    pub total_events: u64, // всего создано событий
    pub pn_count: u64,     // creatorStats records, including administratively banned profiles
    pub wallet_count: u64, // registered wallet-name records
    pub disputed_count: u64, // all disputed events, not the newest page
}
