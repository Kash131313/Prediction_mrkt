import test from 'node:test';import assert from 'node:assert/strict';import {senderTransferStatus} from '../src/core/sender-transfer-status.js';
test('sent means proven sender execution and all exact outgoing messages, never presumed recipient credit',()=>{
 const entry={execution:null,recipients:['a','b'],progress:[{status:'pending',message_id:null},{status:'pending',message_id:null}]};assert.equal(senderTransferStatus(entry),'pending');
 entry.execution=true;assert.equal(senderTransferStatus(entry),'rejected');entry.progress[0].message_id='id1';assert.equal(senderTransferStatus(entry),'partial');entry.progress[1].message_id='id2';assert.equal(senderTransferStatus(entry),'sent');entry.execution=false;assert.equal(senderTransferStatus(entry),'rejected');
});
