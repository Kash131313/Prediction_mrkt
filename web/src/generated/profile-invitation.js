export function incomingInvitationAvailability(event, now) {
  const visible = event?.is_private === true && event.invite_accepted === false && event.status_code === 2
    && !event.cancelled && !event.resolved;
  const deadline = event?.betting_deadline;
  return {visible, accept:visible && Number.isSafeInteger(deadline) && deadline > 0 && deadline <= 0xffffffff
    && Number.isSafeInteger(now) && now >= 0 && now < deadline};
}
