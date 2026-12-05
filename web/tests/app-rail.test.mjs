import test from 'node:test';
import assert from 'node:assert/strict';
import {railTab, readRailOpen, RAIL_ROUTES, RAIL_CSS, BOTTOM_NAV_CSS} from '../src/app-rail.js';

test('side menu highlights the right item for every kind of screen', () => {
  assert.equal(railTab('main'), 'home');
  for (const s of ['market-main', 'market-event', 'market-create']) assert.equal(railTab(s), 'market');
  for (const s of ['wallet-dashboard', 'wallet-history', 'wallet-transfer']) assert.equal(railTab(s), 'wallet');
  assert.equal(railTab('exchange-main'), 'exchange');
  assert.equal(railTab('ai-manager'), 'assistant');
  assert.equal(railTab('notifications-center'), 'notifications');
  for (const s of ['settings', 'language', 'auto-lock', 'wallet-password-change']) assert.equal(railTab(s), 'settings');
  assert.deepEqual(Object.values(RAIL_ROUTES), ['main', 'market-main', 'wallet-dashboard', 'exchange-main', 'settings', 'ai-manager', 'notifications-center']);
});

test('on the very first visit the menu is open; afterwards the saved choice wins', () => {
  const store = new Map();
  globalThis.localStorage = {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v))};
  try {
    assert.equal(readRailOpen(), true);
    store.set('4all.web.rail-open', '0'); assert.equal(readRailOpen(), false);
    store.set('4all.web.rail-open', '1'); assert.equal(readRailOpen(), true);
  } finally { delete globalThis.localStorage; }
});

test('phone keeps the bottom pill, monitor (768+) shows the side rail and hides the bottom menu', () => {
  assert.match(RAIL_CSS, /\.app-rail\{display:none\}/);
  assert.match(RAIL_CSS, /@media \(min-width:768px\)\{[\s\S]*\.app-rail\{position:fixed/);
  assert.match(BOTTOM_NAV_CSS, /@media \(max-width:767px\)\{[\s\S]*\.bottom-nav\{margin/);
  assert.match(BOTTOM_NAV_CSS, /@media \(min-width:768px\)\{\.bottom-nav\{display:none!important\}/);
});
