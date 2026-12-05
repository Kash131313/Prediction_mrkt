pub(super) fn same_address(actual: &str, expected: &str) -> bool {
    let account = expected.strip_prefix("0:").unwrap_or(expected);
    if let Some((dapp, id)) = actual.split_once("::") {
        return dapp.eq_ignore_ascii_case(DAPP_ID) && id.eq_ignore_ascii_case(account);
    }
    actual.strip_prefix("0:").is_some_and(|id| id.eq_ignore_ascii_case(account))
}
