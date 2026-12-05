// PM5 v12 «молчание = согласие» (22.11.2026): офлайн-проверка на копии живого контракта.
// Сеть не используется: синтетические адреса и деньги, время задаётся явно.
// Запуск: node scripts/check_pm5_private_silence.mjs SNAPSHOT.boc CANDIDATE.tvc REPORT.json
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
assert.equal(args.length, 3, 'Usage: node scripts/check_pm5_private_silence.mjs SNAPSHOT.boc CANDIDATE.tvc REPORT.json');
const [snapshot, candidate, reportPath] = args.map(p => path.resolve(p));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pm5-silence-'));
const cli = process.env.ASTRA_TVM_CLI || path.join(os.homedir(), '.local/bin/tvm-cli-3');
const probe = process.env.ASTRA_PM5_SNAPSHOT || path.join(root, 'media-server/chain-push-watcher/target/debug/pm5_snapshot');
const abi = path.join(root, 'contracts/PredictionMarketV5.abi.json');
const run = (cmd, a) => execFileSync(cmd, a, {encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024, cwd: work});
const write = (name, value) => { const f = path.join(work, name + '.json'); fs.writeFileSync(f, JSON.stringify(value)); return f; };
const inspect = (account, label) => { const f = path.join(work, label + '.json'); run(probe, ['inspect', account, abi, f]); return JSON.parse(fs.readFileSync(f)); };

const base = inspect(snapshot, 'source');
const newCode = path.join(work, 'new-code.boc');
run(probe, ['fixture-code', snapshot, candidate, newCode]);

const ID = '9101', C = '0:' + 'a'.repeat(64), O = '0:' + 'b'.repeat(64), Z = '0:' + '0'.repeat(64);
const V1 = '0:' + 'c'.repeat(64), V2 = '0:' + 'd'.repeat(64), KEEPER = '0:' + 'e'.repeat(64);
const T0 = 1_900_000_000, TIMEOUT = 3600, COOLING = 600;
const STAKE = 100;

function fixture(codeAccount, label, {published = false} = {}) {
  const d = structuredClone(base);
  const tpl = Object.values(d.events).find(e => e.isPrivate) || Object.values(d.events)[0];
  const cfgTpl = d.eventConfigs[tpl.id];
  const posTpl = Object.values(d.betPositions)[0];
  const statsTpl = Object.values(d.creatorStats)[0];
  const publicPool = published ? 2 * STAKE : 0, privatePool = 2 * STAKE;
  d.events[ID] = {...tpl, id: ID, creator: C, opponent: O, createdAt: String(T0 - 7200), deadline: String(T0),
    resolveBy: String(T0 + TIMEOUT), coolingEnd: '0', disputeExpiresAt: '0', status: '1', outcomeCount: '2',
    winner: '255', pendingWinner: '255', creatorOutcome: '1', opponentOutcome: '2',
    creatorFeePercent: published ? '1' : '0', refundMode: '0', isPrivate: true, inviteAccepted: true,
    isPublished: published, payWinnersEnabled: false, creatorPublicationApproved: published,
    opponentPublicationApproved: published, creatorPrivateResultApproved: false, opponentPrivateResultApproved: false,
    feesSettled: false, refundPublicPool: false, privateResultProposer: Z,
    participantCount: published ? '4' : '2', betCount: published ? '4' : '2',
    totalPool: String(publicPool + privatePool), publicPool: String(publicPool), privatePool: String(privatePool),
    creatorDeposit: '0', requiredPublicDeposit: published ? '20' : '0',
    creatorPublicationDeposit: published ? '10' : '0', opponentPublicationDeposit: published ? '10' : '0',
    totalPaid: '0', platformRevenuePaid: '0', creatorRevenuePaid: '0', depositsReturned: '0', depositsConfiscated: '0'};
  d.eventConfigs[ID] = {...cfgTpl, timeoutPeriod: String(TIMEOUT), coolingPeriod: String(COOLING), platformPercent: '2'};
  d.eventToken[ID] = '1';
  const bets = [['9101', C, '1', '1'], ['9102', O, '2', '1']];
  if (published) bets.push(['9103', V1, '1', '2'], ['9104', V2, '2', '2']);
  d.eventBetIds[ID] = bets.map(b => b[0]);
  d.eventUserBetIds[ID] = {};
  d.hasParticipated[ID] = {};
  for (const [betId, owner, outcome, kind] of bets) {
    d.betPositions[betId] = {...posTpl, betId, eventId: ID, owner, outcome, poolKind: kind, claimed: false, listed: false,
      amount: String(STAKE), askPrice: '0', createdAt: String(T0 - 3600)};
    d.eventUserBetIds[ID][owner] = [betId];
    d.hasParticipated[ID][owner] = true;
  }
  d.privateOutcomePools[ID] = {'1': String(STAKE), '2': String(STAKE)};
  d.privateOutcomeBetCount[ID] = {'1': '1', '2': '1'};
  d.publicOutcomePools[ID] = published ? {'1': String(STAKE), '2': String(STAKE)} : {};
  d.publicOutcomeBetCount[ID] = published ? {'1': '1', '2': '1'} : {};
  for (const a of [C, O]) d.creatorStats[a] = {...statsTpl, eventsTotal: '1', eventsResolved: '0', eventsCancelled: '0', eventsTimedOut: '0',
    eventsDisputed: '0', warnings: '0', reputation: '500', tempBanUntil: '0', permanentBan: false};
  d.activeEventCount[C] = '1';
  d.__fixture_native_balance = '1000000000000';
  d.__fixture_other_balances = {'1': '1000000000000', '2': '1000000000', '3': '1000000000'};
  const account = path.join(work, label + '.boc');
  run(probe, ['fixture', codeAccount, abi, write(label + '-fields', d), account]);
  return account;
}

let count = 0;
function call(account, method, input, sender, atSec) {
  const label = String(++count) + '-' + method;
  const message = path.join(work, label + '.boc'), trace = path.join(work, label + '.log');
  run(probe, ['message', account, abi, method, write(label + '-input', {...input, __fixture_sender: sender}), message, 'internal']);
  const result = JSON.parse(run(cli, ['--url', 'http://127.0.0.1:9', '--json', 'debug', 'message', message, '--boc',
    '--addr', account, '--update', '--now', String(atSec * 1000), '--decode_abi', abi, '-o', trace]));
  const ok = result.description?.exit_code === 0 && /success=true, err_code=0/.test(fs.readFileSync(trace, 'utf8'));
  return {ok, exit: result.description?.exit_code};
}
const ev = (account, label) => inspect(account, label).events[ID];
const rows = [];
const check = (name, fn) => { fn(); rows.push(name); console.log('ok  ', name); };
const id = {eventId: ID};

// 1. Лазейка на нынешнем коде (v11): предложение, молчание → пари отменено, штраф создателю.
check('v11 (нынешний код): молчание отменяет пари — лазейка воспроизведена', () => {
  const a = fixture(snapshot, 'old-silence');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + TIMEOUT + 60).ok);
  const e = ev(a, 'old-silence-after');
  assert.equal(e.status, '6'); assert.equal(e.refundMode, '1');
});

// 2. v12: молчание = согласие (без зрителей) → «Завершено», победитель получил пул минус 2%.
check('v12: молчание — результат принят, выплата победителю', () => {
  const a = fixture(newCode, 'silence');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  let e = ev(a, 'silence-proposed');
  assert.equal(Number(e.resolveBy), T0 + 600 + TIMEOUT, 'срок ответа отсчитан от предложения');
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + 600 + TIMEOUT - 60).ok);
  assert.equal(ev(a, 'silence-before').status, '1', 'до срока ответа ничего не происходит');
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + 600 + TIMEOUT + 60).ok);
  e = ev(a, 'silence-after');
  assert.equal(e.status, '5'); assert.equal(e.winner, '1'); assert.equal(e.refundMode, '0');
  assert.equal(e.payWinnersEnabled, true);
  assert.equal(Number(e.totalPaid), 2 * STAKE - Math.floor(2 * STAKE * 2 / 100), 'победителю 196 из 200');
  const d = inspect(a, 'silence-state');
  assert.equal(d.betPositions['9101'].claimed, true);
  assert.equal(Number(d.creatorStats[C].eventsTimedOut), 0, 'штрафа за таймаут нет');
});

// 3. Подтверждение — как раньше.
check('v12: подтверждение второй стороной — как раньше', () => {
  const a = fixture(newCode, 'confirm');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '2'}, O, T0 + 600).ok);
  assert.ok(call(a, 'confirmPrivateResult', {...id, winner: '2'}, C, T0 + 1200).ok);
  const e = ev(a, 'confirm-after');
  assert.equal(e.status, '5'); assert.equal(e.winner, '2');
});

// 4. Спор — как раньше.
check('v12: спор второй стороны — идёт к администратору', () => {
  const a = fixture(newCode, 'dispute');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  assert.ok(call(a, 'disputePrivateResult', id, O, T0 + 1200).ok);
  assert.equal(ev(a, 'dispute-after').status, '4');
});

// 5. Предложение в последнюю минуту: у второй стороны остаётся полное время, она успевает оспорить.
check('v12: предложение в последнюю минуту — вторая сторона успевает ответить', () => {
  const a = fixture(newCode, 'late');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + TIMEOUT - 1).ok);
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + TIMEOUT + 60).ok);
  assert.equal(ev(a, 'late-mid').status, '1', 'пари не отменено и не принято');
  assert.ok(call(a, 'disputePrivateResult', id, O, T0 + TIMEOUT + 1800).ok);
  assert.equal(ev(a, 'late-after').status, '4');
});

// 6. Опубликованное пари со ставками зрителей: после молчания — «Проверка результата».
check('v12: молчание в пари со зрителями — «Проверка результата»', () => {
  const a = fixture(newCode, 'published', {published: true});
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + 600 + TIMEOUT + 60).ok);
  const e = ev(a, 'published-after');
  assert.equal(e.status, '3'); assert.equal(e.winner, '1');
  assert.equal(Number(e.coolingEnd), T0 + 600 + TIMEOUT + 60 + COOLING);
});

// 7. Никто не предложил — прежний таймаут создателя.
check('v12: никто не предложил — прежний возврат по таймауту', () => {
  const a = fixture(newCode, 'nobody');
  assert.ok(call(a, 'syncEvent', id, KEEPER, T0 + TIMEOUT + 60).ok);
  const e = ev(a, 'nobody-after');
  assert.equal(e.status, '6'); assert.equal(e.refundMode, '1');
});

// 8. Кнопка «Возврат по истёкшему сроку» (triggerTimeout) тоже принимает предложение.
check('v12: triggerTimeout после молчания принимает результат', () => {
  const a = fixture(newCode, 'trigger');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  assert.ok(call(a, 'triggerTimeout', id, KEEPER, T0 + 600 + TIMEOUT + 60).ok);
  const e = ev(a, 'trigger-after');
  assert.equal(e.status, '5'); assert.equal(e.winner, '1');
});

// 9. После срока ответа вторая сторона уже не может оспорить: результат принят первым.
check('v12: спор после срока ответа не открывается', () => {
  const a = fixture(newCode, 'toolate');
  assert.ok(call(a, 'proposePrivateResult', {...id, winner: '1'}, C, T0 + 600).ok);
  call(a, 'disputePrivateResult', id, O, T0 + 600 + TIMEOUT + 60);
  assert.equal(ev(a, 'toolate-after').status, '5');
});

fs.writeFileSync(reportPath, JSON.stringify({checked: rows, snapshot: path.basename(snapshot), candidate: path.basename(candidate)}, null, 2));
console.log(`\nВсего проверок: ${rows.length}. Отчёт: ${reportPath}`);
