// Compare independently observed deliveries with ABI-decoded signals from local TVM.
import assert from 'node:assert/strict';
export function checkPaymentTraces(output, currency) {
  const calls = output.messages.map(m => m.BodyCall || {});
  const declared = calls.flatMap(c => c.MarketPaymentsV1 ? [c.MarketPaymentsV1] : []);
  const actual = calls.flatMap(c => c.TestTransfer ? [c.TestTransfer] : []);
  const traces = declared.flatMap(signal => {
    assert.equal(signal.eventId, '73');assert.equal(signal.tokenId, String(currency));
    assert.ok(signal.payments.length > 0);
    return signal.payments;
  });
  for (const trace of traces) {
    const kind=Number(trace.kind), mode=Number(trace.refundMode);
    assert.ok(kind>=1 && kind<=13);assert.ok(BigInt(trace.amount)>0n);
    assert.equal(BigInt(trace.betId)>0n,kind<=3);
    assert.ok(kind===2 ? mode>=1 && mode<=6 : mode===0);
  }
  const key = value => JSON.stringify([value.recipient,value.amount]);
  assert.deepEqual(traces.map(key).sort(),actual.map(key).sort(),'Trace multiset must equal all positive deliveries');
  return traces;
}
