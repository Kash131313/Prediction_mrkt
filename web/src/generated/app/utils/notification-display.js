// Presentation only: keep the original durable card, IDs and read state intact.
export function publicNotificationText(card, locale = 'ru') {
  const native = /VMSHELL\b/i;
  const title = String(card.title || ''), body = String(card.body || '');
  if (!native.test(title + '\n' + body)) return card;
  const asset = /[+-]?\d+(?:[.,]\d+)?\s*(?:NACKL|SHELL|USDC)\b/i;
  if (!asset.test(body)) return null;
  const clean = text => text.split(/\s*[·•|]\s*|\r?\n/).map(part => {
    if (!native.test(part)) return part;
    const rest = part.replace(/(?:[,;]\s*)?(?:(?:network fee|fee|комиссия сети|комиссия|газ)\s*:?\s*)?[+-]?\s*\d+(?:[.,]\d+)?\s*VMSHELL\b/gi, '').replace(/VMSHELL\b/gi, '').replace(/[,;:\s]+$/, '').trim();
    return asset.test(rest) ? rest : '';
  }).filter(Boolean).join('\n');
  return {...card, title: native.test(title) ? (String(locale).startsWith('ru') ? 'Перевод' : 'Transfer') : title, body: clean(body)};
}
