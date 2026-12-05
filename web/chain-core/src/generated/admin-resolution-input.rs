fn resolution_input(payload:&admin_resolution::AdminResolvePayload)->Vec<Token>{
    let input = vec![
        Token::new(
            "eventId",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.event_id),
                size: 64,
            }),
        ),
        Token::new("refundAll", TokenValue::Bool(payload.refund_all)),
        Token::new("returnDeposit", TokenValue::Bool(payload.return_deposit)),
        Token::new(
            "confiscateDeposit",
            TokenValue::Bool(payload.confiscate_deposit),
        ),
        Token::new(
            "publicationFault",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.publication_fault),
                size: 8,
            }),
        ),
        Token::new(
            "skipRatingPenalty",
            TokenValue::Bool(payload.skip_rating_penalty),
        ),
        Token::new(
            "ratingPenalty",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.rating_penalty),
                size: 32,
            }),
        ),
        Token::new("payWinners", TokenValue::Bool(payload.pay_winners)),
        Token::new(
            "winner",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.winner),
                size: 8,
            }),
        ),
        Token::new(
            "tempBanDays",
            TokenValue::Uint(tvm_abi::Uint {
                number: num_bigint::BigUint::from(payload.temp_ban_days),
                size: 32,
            }),
        ),
        Token::new("emitWarning", TokenValue::Bool(payload.emit_warning)),
        Token::new("permanentBan", TokenValue::Bool(payload.permanent_ban)),
        Token::new("freezePayouts", TokenValue::Bool(payload.freeze_payouts)),
        Token::new("comment", TokenValue::String(payload.comment.clone())),
    ];
input
}
