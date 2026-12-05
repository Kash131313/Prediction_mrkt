// Bounded administrative pages. A creator cursor is an index offset, not an event ID.






export function validateAdminStats(stats) {
  if (!stats || ['total_events','pn_count','wallet_count','disputed_count'].some(key=>!Number.isSafeInteger(stats[key]) || stats[key] < 0)
      || stats.disputed_count > stats.total_events) throw Error('Invalid administrative statistics');
  return stats;
}


