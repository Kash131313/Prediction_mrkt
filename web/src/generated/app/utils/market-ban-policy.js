// A capability comes from executed code, not a guessed contract revision.
export function marketBanDecision(status, action, now = Date.now()) {
  if (!status || typeof status.banned !== 'boolean' || typeof status.permanent !== 'boolean'
      || !Number.isSafeInteger(status.temp_ban_until) || status.temp_ban_until < 0
      || status.temp_ban_until > 4294967295
      || status.banned && !status.permanent && status.temp_ban_until === 0) return 'MARKET_BAN_UNAVAILABLE';
  if (!['participation','exit','maintenance'].includes(action)) return 'MARKET_BAN_UNAVAILABLE';
  const banned = status.permanent || status.temp_ban_until * 1000 > now;
  if (!banned) return null;
  if (action === 'maintenance') return null;
  if (action === 'participation') return 'MARKET_BAN_PARTICIPATION';
  return status.ban_policy_version === 1 ? null : 'MARKET_BAN_LEGACY';
}


