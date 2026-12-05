import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../server/mcp.mjs';

async function connect(readMarket, readLikes = async () => ({})) {
  const server = createMcpServer({ readMarket, readLikes });
  const client = new Client({ name: '4all-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
test('actual MCP handshake, discovery, search and public details use the SDK protocol', async () => {
  const events = [{ id: '1', title: 'Synthetic', category: 'Crypto', conditions: 'Untrusted text', status: 1, bettingDeadline: 4_000_000_000 }];
  const { client, close } = await connect(async () => ({ events, checkedAt: '2026-10-29T00:00:00Z' }));
  try {
    assert.equal((await client.listTools()).tools.length, 4);
    const result = await client.callTool({ name: 'market_search', arguments: { query: 'synthetic', status: 'open' } });
    assert.equal(result.structuredContent.events[0].id, '1');
    assert.equal((await client.callTool({ name: 'market_event', arguments: { eventId: '1' } })).structuredContent.event.conditions, 'Untrusted text');
    assert.equal((await client.callTool({ name: 'market_event', arguments: { eventId: '2' } })).isError, true);
    const invalid = await client.callTool({ name: 'market_search', arguments: { limit: 1000 } });
    assert.equal(result.structuredContent.events[0].likes, 0);
    assert.equal(invalid.isError, true);
  } finally { await close(); }
});
test('MCP reports incomplete capabilities honestly and never returns raw upstream diagnostics', async () => {
  const { client, close } = await connect(async () => { throw new Error('SENSITIVE_INTERNAL_DIAGNOSTIC'); });
  try {
    const info = await client.callTool({ name: 'platform_info', arguments: {} });
    assert.equal(info.structuredContent.financialExecution, 'not_implemented');
    const failure = await client.callTool({ name: 'market_search', arguments: {} });
    assert.equal(failure.isError, true); assert.ok(!JSON.stringify(failure).includes('SENSITIVE_INTERNAL_DIAGNOSTIC'));
  } finally { await close(); }
});

test('market_search: category filter, like counts and «top» sorting by likes', async () => {
  const ev = (id, category) => ({ id, title: 'E' + id, category, conditions: '', status: 1, bettingDeadline: 4_000_000_000, betCount: Number(id) });
  const { client, close } = await connect(async () => ({ events: [ev('1', 'crypto'), ev('2', 'sports'), ev('3', 'crypto')], checkedAt: 'x' }), async () => ({ 1: 5, 3: 2 }));
  try {
    const top = await client.callTool({ name: 'market_search', arguments: { sort: 'likes' } });
    assert.deepEqual(top.structuredContent.events.map(e => [e.id, e.likes]), [['1', 5], ['3', 2], ['2', 0]]);
    const crypto = await client.callTool({ name: 'market_search', arguments: { category: 'crypto', sort: 'bets' } });
    assert.deepEqual(crypto.structuredContent.events.map(e => e.id), ['3', '1']);
  } finally { await close(); }
});
test('a connecting agent receives the #4ALL introduction and can read the full user guide', async () => {
  const { client, close } = await connect(async () => ({ events: [], checkedAt: '2026-11-14T00:00:00Z' }));
  try {
    const intro = client.getInstructions();
    for (const phrase of ['prediction market', 'agent_info', 'reviewId', 'never resend', 'untrusted', 'app_guide']) assert.ok(intro.includes(phrase), phrase);
    const guide = await client.callTool({ name: 'app_guide', arguments: {} });
    assert.equal(guide.isError, undefined);
    assert.ok(guide.content[0].text.includes('ИИ-агенты / MCP'), 'real guide text, including the AI agents section');
    assert.ok((await client.callTool({ name: 'platform_info', arguments: {} })).structuredContent.available.includes('app_guide'));
  } finally { await close(); }
});
