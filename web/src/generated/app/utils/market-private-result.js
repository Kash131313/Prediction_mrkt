// Display eligibility; Rust rechecks identities, approval flags and timing before signing.
export function privateResultAvailability(event, participant, proposer, now) {
  const none = {propose:false,confirm:false,waiting:false,winner:null};
  const raw = event?._raw;
  if (participant !== true || event?.status !== "active" || event.resolved || event.cancelled || event.disputed
      || raw?.is_private !== true || raw.invite_accepted !== true || raw.status_code !== 1) return none;
  const {deadline,resolve_by:end,pending_winner:winner} = raw;
  if (![deadline,end,now].every(Number.isSafeInteger) || deadline <= 0 || end < deadline || end > 0xffffffff
      || now < deadline || now > end) return none;
  if (winner === 255) return {...none,propose:true};
  if (![1,2].includes(winner)) return none;
  return {...none,confirm:proposer === false,waiting:proposer === true,winner};
}
