import test from 'node:test';
import assert from 'node:assert/strict';
import {mapStatus} from '../scripts/app-map.mjs';

test('application map matches sources and documents every screen', async () => {
  const {m, doc, fresh, current, i} = await mapStatus();
  assert.deepEqual(m.missing, [], 'Add missing command data sources in web/scripts/app-map.mjs');
  assert.equal(current, fresh, 'Regenerate docs/APP_MAP.md with node web/scripts/app-map.mjs');
  const manual = doc.slice(0, i);
  const missing = [...m.screens.map(s => s.name), ...m.nativeScreens]
    .filter(name => !manual.includes('`' + name + '`'));
  assert.deepEqual(missing, [], 'Document missing screens in docs/APP_MAP.md');
});
