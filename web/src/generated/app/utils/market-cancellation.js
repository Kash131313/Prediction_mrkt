// Preliminary display rules; Rust repeats the authoritative checks on a fresh snapshot.
export function cancellationMode(event, isCreator, now) {
  const raw = event?._raw;
  if (isCreator !== true || event?.status !== "active" || event.resolved || event.cancelled || event.disputed
      || ![1,2].includes(raw?.status_code) || typeof raw.is_private !== "boolean") return null;
  if (raw.is_private) {
    if (typeof raw.invite_accepted !== "boolean") return null;
    if (!raw.invite_accepted) {
      return Number.isSafeInteger(now) && Number.isSafeInteger(raw.deadline) && raw.deadline > 0
        && raw.deadline <= 0xffffffff && now < raw.deadline ? 4 : null;
    }
  }
  if (!Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(raw.resolve_by)
      || raw.resolve_by <= 0 || raw.resolve_by > 0xffffffff || now > raw.resolve_by) return null;
  return raw.total_pool === "0" ? 3 : null;
}
