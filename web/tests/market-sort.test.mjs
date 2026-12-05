// Раздел «Сортировка» в фильтрах маркета (22.11.2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import { marketCatalogEvents, marketCatalogText } from '../src/generated/app/utils/market-catalog.js';
import * as native from '../src/generated/native/market-catalog.js';
import { normalizeMarketFilters } from '../src/generated/app/utils/market-filter-preferences.js';

const ev = (id, token, pool, participants, deadline, nano) => ({ id: String(id), title: 'Event ' + id, category: 'sports',
  bet_token: token, pool, participants, _raw: { is_private: false, betting_deadline: deadline, ...(nano ? { total_pool: nano } : {}) } });
const events = [
  ev(1, 3, '50', 1, 300), ev(2, 1, '5', 3, 100), ev(3, 2, '9', 2, 200),
  ev(4, 1, '15', 1, 400), ev(5, 3, '5.08', 5, 500), ev(6, 1, '15.5 NACKL', 1, 600),
];
const ids = (filters, list = events, fn = marketCatalogEvents) => fn(list, filters, 0).map(e => e.id);

test('Пул: сначала NACKL, потом SHELL, потом USDC; внутри — от большего к меньшему', () => {
  assert.deepEqual(ids({ sort: 'pool' }), ['6', '4', '2', '3', '1', '5']);
  assert.deepEqual(ids({ sort: 'pool' }, events, native.marketCatalogEvents), ['6', '4', '2', '3', '1', '5']);
});

test('Пул внутри одной валюты — по точному числу из контракта', () => {
  const list = [ev(1, 1, '1', 1, 0, '1000000000'), ev(2, 1, '2', 1, 0, '2000000000'), ev(3, 1, '0', 1, 0, '0')];
  assert.deepEqual(ids({ sort: 'pool', token: '1' }, list), ['2', '1', '3']);
});

test('Остальные сортировки и «Хиты» не изменились', () => {
  assert.deepEqual(ids({}), ['6', '5', '4', '3', '2', '1']);
  assert.deepEqual(ids({ sort: 'participants' }), ['5', '2', '3', '6', '4', '1']);
  assert.deepEqual(ids({ sort: 'deadline' }), ['2', '3', '1', '4', '5', '6']);
  assert.deepEqual(ids({ special: 'top', sort: 'pool' }), ['5', '2', '3', '6', '4', '1']);
});

test('Тексты и сохранение выбора', () => {
  assert.deepEqual(Object.keys(marketCatalogText('ru').sorts), ['newest', 'pool', 'deadline', 'participants']);
  assert.equal(marketCatalogText('ru').sorts.deadline, 'Скоро закрытие');
  assert.equal(marketCatalogText('en').sorts.pool, 'Pool');
  const saved = normalizeMarketFilters({ version: 2, sort: 'pool', sections: { sort: true } });
  assert.equal(saved.sort, 'pool');
  assert.equal(saved.sections.sort, true);
});
