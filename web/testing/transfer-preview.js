// Development-only visual harness. Vite's production entry never imports this
// file or its HTML. No keys, wallet storage, chain calls or submission adapter.
import { openTransferUI } from '../src/transfer-ui.js';
import { recipientList, transferIntent, humanAmount } from '../src/core/transfer-model.js';
if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw new Error('LOCAL_TEST_ONLY');
const access = new AbortController(), wallet = '0:' + '1'.repeat(64);
const service = {
  async prepare(draft) {
    const refs = recipientList(draft.recipients, draft.batchMode);
    if (refs.some(ref => ref.name)) throw new Error('TRANSFER_NAME_NOT_REGISTERED');
    const intent = transferIntent(wallet, refs.map(ref => ref.address), draft.token, humanAmount(draft.amount, draft.token), draft.batchMode);
    return { ...intent, recipientRefs: refs, reserveNano: '25000000' };
  },
  async state() { return { blocked: false, records: [] }; },
  async submit() { throw new Error('DIAGNOSTIC_NO_SUBMISSION'); },
  async recheck() { throw new Error('DIAGNOSTIC_NO_SUBMISSION'); },
};
document.querySelector('#open').onclick = () => openTransferUI({ service, session: { actionSignal: access.signal }, language: 'ru',
  onBack: () => { document.querySelector('#closed').textContent = 'Возврат к тестовой странице выполнен.'; } });

// A purely in-memory UI race: a receipt arrives before the delayed submission
// callback. Neither method accesses the real WalletTransfers or network.
document.querySelector('#delayed').onclick = () => {
  let current, checks = 0;
  document.querySelector('#checks').textContent = 'Проверок результата: 0';
  const delayed = { ...service,
    async submit(review, _testWord, { signal, onAuthorized, onReserved }) {
      signal.throwIfAborted(); onAuthorized();
      const initial = { version: 1, kind: 'transfer', entry: {
        message_id: 'b'.repeat(64), body_hash: 'c'.repeat(64), signer: 'd'.repeat(64), wallet,
        recipients: review.recipients, token: review.token, amount_each_nano: review.amountEachNano,
        batch_mode: review.batchMode, expires_at: Math.floor(Date.now() / 1000) + 30, created_at: Math.floor(Date.now() / 1000),
        execution: null, outcome: 'pending', progress: review.recipients.map(address => ({ address, message_id: null, status: 'pending' })),
      } };
      current = structuredClone(initial); onReserved(structuredClone(initial));
      await new Promise(resolve => setTimeout(resolve, 8000));
      document.querySelector('#checks').textContent = `Поздний ответ получен. Проверок результата: ${checks}`;
      return { record: initial, acceptedByNode: true };
    },
    async recheck() {
      checks++; current.entry.execution = true; current.entry.outcome = 'delivered';
      current.entry.progress.forEach((p, i) => { p.message_id = (i + 1).toString(16).padStart(64, '0'); p.status = 'credited'; });
      document.querySelector('#checks').textContent = `Проверок результата: ${checks}`;
      return structuredClone(current);
    },
    async state() { return { blocked: current?.entry.execution === null, records: current ? [structuredClone(current)] : [] }; },
  };
  openTransferUI({ service: delayed, session: { actionSignal: access.signal }, language: 'ru' });
};
