// Сторож маркета #4ALL (10.11.2026). Отдельная служба на сервере (4all-keeper).
// Раз в минуту смотрит события и сам двигает их дальше, когда срок прошёл, а никто не нажал:
//   • оставшиеся порции выплат/возвратов        → continueAutoSettlement
//   • время для спора закончилось              → finalizeEvent (открыть выплаты)
//   • просрочки: приглашение, объявление результата, истёкший спор → syncEvent (возвраты)
// Уведомлений не шлёт: напоминания создателю отправляет служба acki-chain-push-watcher.
// Эти функции контракта публичные, газ платит сам PM5. Подпись — одноразовым ключом
// сторожа, создаваемым при каждом запуске: у него нет прав и денег, секретов на диске нет.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {ed25519} from '@noble/curves/ed25519.js';

const MARKET = '0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8';
const DAPP = MARKET.slice(2);
const API = 'https://mainnet.ackinacki.org';
export const KEEPER_RULES = Object.freeze({repeatAfterSec: 180, maxActionsPerCycle: 10, syncGapMs: 7000});

// Решение по одному событию из публичного каталога. auto — состояние авторасчёта (для статусов 5/6).
export function keeperAction(ev, now, auto = null) {
  const s = Number(ev.status), n = x => Number(x || 0);
  if (s === 3 && n(ev.coolingEnd) > 0 && now >= n(ev.coolingEnd)) return 'finalizeEvent';
  if (s === 1 && n(ev.resolveBy) > 0 && now > n(ev.resolveBy)) return 'syncEvent';
  // Срок приглашения (приём ставок) всегда не позже срока события: после него приглашение точно просрочено.
  if (s === 2 && n(ev.deadline) > 0 && now > n(ev.deadline)) return 'syncEvent';
  if (s === 4 && n(ev.disputeExpiresAt) > 0 && now > n(ev.disputeExpiresAt)) return 'syncEvent';
  if ((s === 5 || s === 6) && auto && auto.completed === false) return 'continueAutoSettlement';
  return null;
}

// Временный сбой сети: нода не переслала сообщение производителю блоков, перегрузка, таймаут.
export const transientNodeError = text => /INTERNAL_ERROR|redirection to the Block Producer has failed|client error \(Connect\)|timed? ?out|Too Many Requests|temporarily unavailable|Service Unavailable/i.test(String(text || ''));

async function main() {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const {default: init, execute} = await import(new URL('../public/sdk/fourall_web_chain.js', import.meta.url));
  await init({module_or_path: await readFile(root + 'public/sdk/fourall_web_chain_bg.wasm')});
  const contracts = JSON.parse(await readFile(root + 'src/generated/contracts.json', 'utf8'));
  const run = request => JSON.parse(execute(JSON.stringify(request)));
  // KEEPER_DRY_RUN=1 — только показать, что было бы сделано; KEEPER_ONCE=1 — один цикл и выход.
  const dry = process.env.KEEPER_DRY_RUN === '1', once = process.env.KEEPER_ONCE === '1';
  const secretKey = ed25519.utils.randomSecretKey(), publicKey = Buffer.from(ed25519.getPublicKey(secretKey)).toString('hex');
  const recent = new Map(), settled = new Set(), log = (...a) => console.log('[keeper]', ...a);
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  log('запущен, ключ сторожа', publicKey.slice(0, 12) + '…');

  async function graph(query) {
    const r = await fetch(API + '/graphql', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({query}), signal: AbortSignal.timeout(15000)});
    const v = await r.json(); if (!r.ok || v.errors?.length) throw Error('GRAPHQL'); return v.data;
  }
  async function account() {
    for (let i = 0; i < 4; i++) { try { const d = await graph(`{ blockchain { account(account_id:"${DAPP}", dapp_id:"${DAPP}") { info { boc } } } }`); return d.blockchain.account.info.boc; } catch (e) { await sleep(1500 * (i + 1)); } }
    throw Error('ACCOUNT');
  }
  const getter = (acc, name, input) => run({op: 'getter', account: acc, address: MARKET, abi: JSON.stringify(contracts.pm), decodeAbi: JSON.stringify(contracts.pmDecode), name, input, now: Math.floor(Date.now() / 1000)});

  async function send(method, eventId) {
    const args = {method, eventId: Number(eventId), publicKey, nowMs: Date.now()};
    const {hashToSign} = run({op: 'keeperPrepare', ...args});
    const signature = Buffer.from(ed25519.sign(Buffer.from(hashToSign, 'hex'), secretKey)).toString('hex');
    const msg = run({op: 'keeperAttach', ...args, signature});
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const r = await fetch(API + '/v2/messages', {method: 'POST', headers: {'Content-Type': 'application/json'}, signal: AbortSignal.timeout(10000),
          body: JSON.stringify([{id: msg.messageId, body: msg.body, expire_at: msg.expiresAt, thread_id: null, ext_message_token: null, dapp_id: DAPP, account_id: DAPP}])});
        const text = await r.text();
        if (/DUPLICATE_MESSAGE/.test(text)) return 'duplicate';
        if (r.ok && !/"error"\s*:\s*\{/.test(text)) return 'sent';
        if (!transientNodeError(text) && r.ok) return 'rejected: ' + text.slice(0, 200);
      } catch {}
      await sleep(1000 * (attempt + 1));
    }
    return 'unknown';
  }

  async function cycle() {
    const now = Math.floor(Date.now() / 1000);
    // Все события прямо из контракта (включая неопубликованные частные пари).
    const acc = await account();
    const events = Object.values(getter(acc, 'events', {}).events || {}).sort((a, b) => Number(a.id) - Number(b.id));
    let actions = 0, lastSync = 0;
    for (const ev of events) {
      let auto = null;
      if ([5, 6].includes(Number(ev.status)) && !settled.has(String(ev.id))) {
        try { auto = getter(acc, 'getAutoSettlementState', {eventId: String(ev.id)}); if (auto.completed === true) settled.add(String(ev.id)); } catch {}
      }
      const method = keeperAction(ev, now, auto);
      if (!method || actions >= KEEPER_RULES.maxActionsPerCycle) continue;
      const key = method + ':' + ev.id;
      if (now - (recent.get(key) || 0) < KEEPER_RULES.repeatAfterSec) continue;
      if (method === 'syncEvent') { const wait = lastSync + KEEPER_RULES.syncGapMs - Date.now(); if (wait > 0) await sleep(wait); lastSync = Date.now(); }
      recent.set(key, now); actions++;
      log(`событие #${ev.id} (статус ${ev.status}): ${method} →`, dry ? 'пробный режим, не отправлено' : await send(method, ev.id));
    }
    if (actions || once) log(`проверено событий: ${events.length}, действий: ${actions}`);
    for (const [k, t] of recent) if (now - t > 3600) recent.delete(k);
  }

  for (;;) {
    try { await cycle(); } catch (e) { log('ошибка цикла:', e.message); }
    if (once) { log('один цикл выполнен'); return; }
    await sleep(60000);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
