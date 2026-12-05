// Device preferences only: no queries, wallet data, balances or event snapshots.
import { marketCatalogText } from './market-catalog.js';
import { personalStatusChoices } from './market-personal-view.js';

const MARKET_FILTER_KEY = '4all.market-filters.v2';
export function normalizeMarketFilters(raw) {
  const value = raw && typeof raw === 'object' && raw.version === 2 ? raw : {};
  const choose = (item, allowed, fallback) => allowed.includes(item) ? item : fallback;
  const copy = marketCatalogText('en');
  return {
    version: 2,
    category: choose(value.category, Object.keys(copy.categories), 'all'),
    status: choose(value.status, Object.keys(copy.statuses), 'active'),
    token: choose(value.token, ['all','1','2','3'], 'all'),
    sort: choose(value.sort, ['newest','pool','deadline','participants'], 'newest'),
    special: choose(value.special, ['','top','new','deadline'], ''),
    panelOpen: value.panelOpen === true,
    sections: Object.fromEntries(['category','status','token','sort'].map(key => [key, value.sections?.[key] === true])),
    personal: Object.fromEntries(['bets','events','history'].map(section =>
      [section, choose(value.personal?.[section], personalStatusChoices(section), 'all')])),
  };
}
export function readMarketFilters() {
  try {return normalizeMarketFilters(JSON.parse(globalThis.localStorage.getItem(MARKET_FILTER_KEY)));}
  catch {return normalizeMarketFilters(null);}
}
export function saveMarketFilters(value) {
  const checked = normalizeMarketFilters(value);
  // A storage failure must not interrupt filtering or lose the current choice.
  try {globalThis.localStorage.setItem(MARKET_FILTER_KEY, JSON.stringify(checked));} catch {}
  return checked;
}
