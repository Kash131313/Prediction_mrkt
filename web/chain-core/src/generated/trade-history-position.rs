pub(super) fn history_position(id:u64,get:impl FnMut(&str,&[Token])->Result<Vec<Token>,String>)->Result<PositionData,String>{Reader::new(get).position(id)}
