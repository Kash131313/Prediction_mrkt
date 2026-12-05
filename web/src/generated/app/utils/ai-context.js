// Preserve whole recent question/answer pairs within the server's 20 KB body.
export function aiHistoryContext(history) {
  const result = [];
  const bytes = new TextEncoder();
  for (let i = history.length - 2; i >= 0 && result.length < 12; i -= 2) {
    const pair = history.slice(i, i + 2);
    if (pair[0]?.role !== 'user' || pair[1]?.role !== 'assistant'
        || pair.some(turn => typeof turn.content !== 'string')) break;
    const next = [...pair, ...result];
    if (bytes.encode(JSON.stringify(next)).length > 10000) break;
    result.unshift(...pair);
  }
  return result;
}
