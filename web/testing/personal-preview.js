// Development-only harness, never a production entry or an authorization path.
import { openMarketProfile } from '../src/market-profile-ui.js';
import { ChainWorker, marketSnapshot, fetchAccount } from '../src/core/chain.js';
import { readPersonalMarket } from '../src/core/personal-market.js';
import { CONFIG } from '../src/config.js';
if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw new Error('LOCAL_TEST_ONLY');
const test13 = '0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77';
const chain = new ChainWorker(), A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64);
const session = () => ({ identity: { name: 'DiagnosticReadOnly' }, actionSignal: new AbortController().signal });
const locale = () => document.querySelector('#locale').value;
document.querySelector('#public').onclick = () => openMarketProfile({ language: locale(), session: session(), service: {
  async load({ signal, onProgress }) {
    const account = await fetchAccount(CONFIG.market, { signal });
    const info = await chain.call({ op: 'inspect', account, address: CONFIG.market }, { signal });
    const result = await readPersonalMarket({ ...marketSnapshot(chain, account, signal), codeHash: info.codeHash }, test13, { signal, onProgress });
    return { ...result, name: 'Test13', checkedAt: new Date().toISOString() };
  },
} });
const event = (id, status, privateEvent) => ({ id, status, isPrivate: privateEvent, isPublished: false, inviteAccepted: false,
  creator: id === '2' ? B : A, opponent: A, title: id === '2' ? 'Личное приглашение' : 'Тест: <img src=x onerror=alert(1)>',
  category: 'test', conditions: '<script>Это текст условия, а не исполняемый код</script>', source: 'javascript:alert(1)',
  tokenId: id === '1' ? 3 : 1, totalPool: '1.000001', winner: status === 5 ? 0 : 255, refundable: status === 5,
  createdAt: 1, bettingDeadline: 100, deadline: 200, resolveBy: 300, coolingEnd: 0, disputeExpiresAt: 0,
  outcomes: [{ index: 1, name: 'Yes', pool: '1' }, { index: 2, name: 'No', pool: '0.000001' }] });
document.querySelector('#synthetic').onclick = () => {
  let reads = 0;
  openMarketProfile({ language: locale(), session: session(), service: { async load() {
    reads++; document.querySelector('#state').textContent = `Чтений: ${reads}`;
    if (reads > 1) throw new Error('SYNTHETIC_NETWORK_FAILURE');
    return { name: 'Synthetic_1', wallet: A, created: ['1'], invited: ['2'], events: [event('2', 2, true), event('1', 5, false)],
      profile: { rating: 800, reputation: 800, eventsTotal: 1, eventsResolved: 1, eventsCancelled: 0, eventsTimedOut: 0, eventsDisputed: 0, tempBanUntil: 0, permanentBan: false },
      positions: [{ betId: '10', eventId: '1', outcome: 1, amountNano: '1000001', amount: '1.000001', askPrice: '0', askPriceNano: '0', owner: B, owned: false, listed: false, claimed: false, poolKind: 2 }],
    };
  } } });
};
window.addEventListener('pagehide', () => chain.close());
