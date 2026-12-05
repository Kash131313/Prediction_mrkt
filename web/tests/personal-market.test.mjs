import test from 'node:test';
import assert from 'node:assert/strict';
import { readPersonalMarket, readProfile, personalMarketService, LEGACY_PERSONAL_CODE } from '../src/core/personal-market.js';
import { readPublicCatalog } from '../src/core/market.js';
import { personalRows } from '../src/market-profile-ui.js';
import { CONFIG } from '../src/config.js';

const A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64), zero = '0:' + '0'.repeat(64), amount = '9007199254740993001';
function fixture() {
  const calls = [], created = ['1', '3'], invited = ['2'];
  const rows = [{ betId: '10', eventId: '3', owner: A, outcome: '2', amount }, { betId: '11', eventId: '1', owner: B, outcome: '1', amount: '1000001' }];
  const history = [rows[0], rows[1], rows[0]], stats = { eventsTotal: '2', eventsResolved: '1', eventsCancelled: '0', eventsTimedOut: '0', eventsDisputed: '0', warnings: '0', reputation: '800', tempBanUntil: '0', permanentBan: false };
  const snapshot = { codeHash: 'c'.repeat(64), async get(name, input = {}) {
    calls.push({ name, input: structuredClone(input) });
    const eventId = input.eventId;
    if (name === 'getCreatorStats') return structuredClone(stats);
    if (name === 'getConfig') { assert.equal(input.key, '15'); return { value0: '600' }; }
    if (name === 'getTotalEvents') return { value0: '3' };
    if (name === 'getCreatedEventCount') return { value0: String(created.length) };
    if (name === 'getInvitationCount') return { value0: String(invited.length) };
    if (name === 'getUserBetCount') return { value0: String(history.length) };
    if (name === 'getCreatedEventIdsPage' || name === 'getInvitationIdsPage') {
      const ids = name === 'getCreatedEventIdsPage' ? created : invited;
      return { value0: ids.slice(Number(input.offset), Number(input.offset) + Number(input.limit)) };
    }
    if (name === 'getUserPositionsPage') return { value0: structuredClone(history.slice(Number(input.offset), Number(input.offset) + Number(input.limit))) };
    if (name === 'getUserBetIdAt') return { value0: history[Number(input.index)].betId };
    if (name === 'getPosition') {
      const row = rows.find(row => row.betId === input.betId);
      return { ...row, poolKind: '2', claimed: false, listed: input.betId === '10', askPrice: input.betId === '10' ? '1000001' : '0' };
    }
    if (name === 'getEventMeta') return { creator: eventId === '2' ? B : A, opponent: eventId === '2' ? A : zero,
      status: eventId === '1' ? '5' : eventId === '2' ? '2' : '1', winner: eventId === '1' ? '0' : '255', outcomeCount: '2',
      isPrivate: eventId === '2', isPublished: false, inviteAccepted: false, createdAt: '1', deadline: '200', totalPool: '1000001' };
    if (name === 'getEventText') return { title: 'Event ' + eventId, category: 'test', sources: 'https://example.com/result', conditions: '<img onerror=alert(1)> Original' };
    if (name === 'getPrivateBetMeta') return {creatorPublicationApproved:false,opponentPublicationApproved:false};
    if (name === 'getEventTimingV2') return { bettingDeadline: '100', coolingEnd: '0', resolveBy: '300', disputeExpiresAt: '0' };
    if (name === 'getEventToken') return { value0: eventId === '1' ? '3' : '1' };
    if (name === 'getEventBetCount') return { value0: '1' };
    if (name === 'getOutcomeName') return { value0: input.outcomeIndex === '1' ? 'Yes' : 'No' };
    if (name === 'getOutcomePools') return { publicPool: '1000001', privatePool: '0' };
    throw new Error('UNEXPECTED_GETTER_' + name);
  } };
  return { snapshot, calls, created, invited, rows, history, stats };
}

test('personal market joins all indexes, preserves exact amounts and separates current ownership from sold history', async () => {
  const f = fixture(), data = await readPersonalMarket(f.snapshot, A);
  assert.equal(data.profile.rating, 800); assert.deepEqual(data.events.map(e => e.id), ['3', '2', '1']);
  assert.equal(data.positions.length, 2, 'repurchase deduplicated');
  assert.equal(data.positions[0].amountNano, amount); assert.equal(data.positions[0].amount, '9007199254.740993001');
  assert.equal(data.positions[1].owned, false); assert.equal(data.positions[1].amount, '1.000001');
  assert.deepEqual(personalRows(data, 'positions').map(row => row.positions[0].betId), ['10']);
  assert.deepEqual(personalRows(data, 'history', { status: 'sold' }).map(row => row.event.id), ['1']);
  assert.deepEqual(personalRows(data, 'created', { query: '#3' }).map(row => row.event.id), ['3']);
  assert.equal(personalRows(data, 'invitations').length, 1);
  assert.equal(data.events.find(e => e.id === '1').refundable, true);
  assert.equal(personalRows(data, 'history', { status: 'refund' }).length, 1);
  assert.equal(personalRows(data, 'history', { status: 'finished' }).length, 0, 'refund is a separate status');
  assert.ok(f.calls.filter(c => /^(getCreated|getInvitation|getUser)/.test(c.name)).every(c => c.input.user === A));
});

test('profile uses the on-chain default only for a new creator and rejects missing/malformed values', async () => {
  const f = fixture(); f.stats.eventsTotal = '0'; f.stats.reputation = '0';
  assert.equal((await readProfile(f.snapshot, A)).rating, 600);
  for (const change of [s => delete s.reputation, s => s.reputation = '1001', s => s.permanentBan = 'false', s => delete s.eventsResolved]) {
    const f = fixture(); change(f.stats); await assert.rejects(readProfile(f.snapshot, A));
  }
  await assert.rejects(readProfile(f.snapshot, zero));
});

test('every history page is required and repeated positions must agree across page boundaries', async () => {
  const f = fixture(); f.history.splice(0, f.history.length, ...Array.from({ length: 101 }, () => f.rows[0]));
  const data = await readPersonalMarket(f.snapshot, A); assert.equal(data.positions.length, 1);
  assert.deepEqual(f.calls.filter(c => c.name === 'getUserPositionsPage').map(c => [c.input.offset, c.input.limit]), [['0', '100'], ['100', '1']]);
  const base = f.snapshot.get;
  f.snapshot.get = async (name, input) => {
    const result = await base(name, input);
    if (name === 'getUserPositionsPage' && input.offset === '100') result.value0[0].owner = B;
    return result;
  };
  await assert.rejects(readPersonalMarket(f.snapshot, A), /CONFLICTING_PERSONAL_POSITION/);
  for (const broken of ['getCreatedEventIdsPage', 'getInvitationIdsPage', 'getUserPositionsPage']) {
    const f = fixture(), original = f.snapshot.get;
    f.snapshot.get = async (name, input) => name === broken ? { value0: [] } : original(name, input);
    await assert.rejects(readPersonalMarket(f.snapshot, A), /INCOMPLETE_PERSONAL_INDEX/);
  }
});

test('legacy fallback is restricted to the known bytecode; unsupported current getters never become an empty list', async () => {
  const f = fixture(); f.snapshot.codeHash = LEGACY_PERSONAL_CODE;
  assert.equal((await readPersonalMarket(f.snapshot, A)).positions.length, 2);
  assert.equal(f.calls.some(c => c.name === 'getUserPositionsPage'), false);
  const modern = fixture(), base = modern.snapshot.get;
  modern.snapshot.get = async (name, input) => { if (name === 'getUserPositionsPage') throw new Error('MISSING_OUTPUT'); return base(name, input); };
  await assert.rejects(readPersonalMarket(modern.snapshot, A), /MISSING_OUTPUT/);
  assert.equal(modern.calls.some(c => c.name === 'getUserBetIdAt'), false);
});

test('foreign index ownership is rejected before private text, while guest reads still omit the private event', async () => {
  const f = fixture(), base = f.snapshot.get;
  f.snapshot.get = async (name, input) => { const result = await base(name, input); if (name === 'getEventMeta' && input.eventId === '2') result.opponent = B; return result; };
  await assert.rejects(readPersonalMarket(f.snapshot, A), /PERSONAL_INDEX_OWNERSHIP/);
  assert.equal(f.calls.some(c => c.name === 'getEventText' && c.input.eventId === '2'), false);
  const guest = fixture(); assert.deepEqual((await readPublicCatalog(guest.snapshot)).map(e => e.id), ['3', '1']);
  assert.equal(guest.calls.some(c => c.name === 'getEventText' && c.input.eventId === '2'), false);
});

test('changed full ownership, invalid listing, zero amount and cancellation never return a partial success', async () => {
  for (const bad of ['owner', 'listing', 'amount', 'cancel']) {
    const f = fixture(), original = f.snapshot.get, controller = new AbortController();
    f.snapshot.get = async (name, input) => {
      const result = await original(name, input);
      if (name === 'getPosition' && input.betId === '10') {
        if (bad === 'owner') result.owner = B;
        if (bad === 'listing') result.askPrice = '0';
        if (bad === 'amount') result.amount = '0';
      }
      if (name === 'getEventText' && bad === 'cancel') controller.abort();
      return result;
    };
    await assert.rejects(readPersonalMarket(f.snapshot, A, { signal: controller.signal }));
  }
});

test('oversized indexes and unsafe IDs cannot be truncated into a successful or empty personal result', async () => {
  for (const countName of ['getCreatedEventCount', 'getInvitationCount', 'getUserBetCount']) {
    const f = fixture(), base = f.snapshot.get;
    f.snapshot.get = async (name, input) => name === countName ? { value0: '100001' } : base(name, input);
    await assert.rejects(readPersonalMarket(f.snapshot, A), /INVALID_CHAIN_INTEGER/);
  }
  const f = fixture(); f.created[0] = '9007199254740992';
  await assert.rejects(readPersonalMarket(f.snapshot, A), /INVALID_CHAIN_INTEGER/);
  const empty = fixture(); empty.created.length = 0; empty.invited.length = 0; empty.history.length = 0;
  const data = await readPersonalMarket(empty.snapshot, A);
  assert.deepEqual(data.events, []); assert.deepEqual(data.positions, []);
  assert.equal(empty.calls.some(call => call.name === 'getPosition' || /IdsPage|PositionsPage/.test(call.name)), false);
});

test('locking then reopening the same identity revokes a personal read before its next network request', async () => {
  const identity = { name: 'Synthetic_1', publicKey: 'a'.repeat(64), binding: { address: A } };
  let access = new AbortController(), release, network = 0;
  const session = { get identity() { return structuredClone(identity); }, get actionSignal() { return access.signal; } };
  const service = personalMarketService({ session, reader: { snapshot: () => new Promise(resolve => { release = resolve; }) },
    fetchAccount: async () => { network++; throw new Error('MUST_NOT_READ'); } });
  const pending = service.load(); while (!release) await new Promise(resolve => setTimeout(resolve, 0));
  access.abort(); access = new AbortController(); release();
  await assert.rejects(pending, { name: 'AbortError' }); assert.equal(network, 0);
});

test('personal service pins one PM account and proves the registry binding before loading private indexes', async () => {
  for (const matches of [true, false]) {
    const f = fixture(), access = new AbortController(), identity = { name: 'Synthetic_1', binding: { address: A } };
    const service = personalMarketService({ session: { identity, actionSignal: access.signal }, reader: { snapshot: async () => {} },
      fetchAccount: async address => { assert.equal(address, CONFIG.market); return 'one immutable snapshot'; },
      chain: { call: async request => { assert.equal(request.account, 'one immutable snapshot'); return { active: true, codeHash: 'c'.repeat(64) }; } },
      marketSnapshot: (_, account) => { assert.equal(account, 'one immutable snapshot'); return { get: (name, input) => name === 'getAddressByWalletName'
        ? { value0: matches ? A : B } : f.snapshot.get(name, input) }; },
    });
    if (matches) assert.equal((await service.load()).wallet, A);
    else { await assert.rejects(service.load(), /WALLET_IDENTITY_MISMATCH/); assert.equal(f.calls.length, 0); }
  }
});

test('secondary service proves registry identity and revokes quotes on session lock',async()=>{
 const identity={name:'Synthetic_1',binding:{address:A}},request={action:'purchase',eventId:'73',betId:'101'};
 for(const mode of ['success','registry','locked']){
  const access=new AbortController();let reads=0;
  const service=personalMarketService({session:{identity,actionSignal:access.signal},reader:{snapshot:async()=>{}},fetchAccount:async()=> 'immutable market account',chain:{call:async()=>({active:true,codeHash:'c'.repeat(64)})},
   marketSnapshot:(_,account)=>{assert.equal(account,'immutable market account');return {get:async()=>({value0:mode==='registry'?B:A}),secondary:async(wallet,reviewed,{signal})=>{reads++;assert.equal(wallet,A);assert.deepEqual(reviewed,request);assert.equal(signal.aborted,false);if(mode==='locked')access.abort();return {...request,tokenId:3,salePercent:2,priceNano:'9',seller:B,feeRecipient:B};}};}});
  if(mode==='success')assert.equal((await service.secondary(request)).priceNano,'9');
  else await assert.rejects(service.secondary(request),mode==='registry'?/WALLET_IDENTITY_MISMATCH/:{name:'AbortError'});
  assert.equal(reads,mode==='registry'?0:1);
 }
});
