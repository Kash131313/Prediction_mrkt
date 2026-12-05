#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all="snake_case")]
pub enum ListingAction { Create, Edit, Cancel }
