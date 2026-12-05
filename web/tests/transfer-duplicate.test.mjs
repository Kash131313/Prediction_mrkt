import test from 'node:test';
import assert from 'node:assert/strict';
import {isDuplicateOfSameMessage} from '../src/core/transfer-network.js';

const id = 'a'.repeat(64), other = 'b'.repeat(64);
test('duplicate of the same signed message counts as already accepted', () => {
  assert.equal(isDuplicateOfSameMessage(JSON.stringify([{id, error: {code: 'DUPLICATE_MESSAGE', message: 'duplicate'}}]), id), true);
  assert.equal(isDuplicateOfSameMessage(JSON.stringify({error: {code: 'DUPLICATE_MESSAGE'}}), id), true);
});
test('other errors, other messages and garbage are never treated as accepted', () => {
  assert.equal(isDuplicateOfSameMessage(JSON.stringify([{id: other, error: {code: 'DUPLICATE_MESSAGE'}}]), id), false);
  assert.equal(isDuplicateOfSameMessage(JSON.stringify([{id, error: {code: 'WRONG_DAPP_ID'}}]), id), false);
  assert.equal(isDuplicateOfSameMessage('DUPLICATE_MESSAGE but not json', id), false);
  assert.equal(isDuplicateOfSameMessage(JSON.stringify([{id, error: {code: 'DUPLICATE_MESSAGE'}}, {id}]), id), false);
});
