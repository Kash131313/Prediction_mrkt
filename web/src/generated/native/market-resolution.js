// Read-only eligibility. Rust repeats every check against a fresh contract snapshot.
export function canAnnounceResult(event, isCreator, now) {
  const raw = event?._raw;
  if (isCreator !== true || event?.status !== "active" || event.resolved || event.cancelled || event.disputed
      || raw?.status_code !== 1 || raw.is_private !== false || raw.outcome_count !== 2
      || typeof raw.total_pool !== "string" || !/^[0-9]+$/.test(raw.total_pool) || BigInt(raw.total_pool) === 0n) return false;
  const {deadline, resolve_by: end} = raw;
  return [deadline,end,now].every(Number.isSafeInteger) && deadline > 0 && end >= deadline && end <= 0xffffffff
    && now >= deadline && now <= end;
}
