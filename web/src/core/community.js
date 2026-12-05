// Лайки событий и избранные создатели на стороне сайта (11.11.2026).
// Число лайков открыто всем (GET /likes), свои лайки и избранное приходят с пропуском кошелька.
import {EVENTS_API_ROOT} from './events-client.js';

const state = {likes: {}, liked: new Set(), favorites: new Set(), wallet: null, revision: 0};
const listeners = new Set();
const ID = /^[1-9]\d{0,9}$/, ADDRESS = /^0:[a-f0-9]{64}$/;

function cleanLikes(value) {
  const out = {};
  if (value && typeof value === 'object') for (const [id, n] of Object.entries(value)) if (ID.test(id) && Number.isSafeInteger(n) && n > 0) out[id] = n;
  return out;
}
function emit() { state.revision++; for (const listener of listeners) { try { listener(state); } catch {} } }

export const community = () => state;
export function onCommunity(listener) { listeners.add(listener); return () => listeners.delete(listener); }
// Адрес создателя в любом виде («0:hex», «dapp::hex») → «0:hex».
export function creatorKey(value) {
  const hex = String(value || '').split(/::|:/).at(-1).toLowerCase();
  return /^[a-f0-9]{64}$/.test(hex) ? '0:' + hex : '';
}
export const likesOf = id => state.likes[String(id)] || 0;
export const likedByMe = id => state.liked.has(String(id));
export const isFavorite = creator => state.favorites.has(creatorKey(creator));

export async function refreshLikes({fetchImpl = fetch} = {}) {
  try {
    const response = await fetchImpl(EVENTS_API_ROOT + '/likes', {credentials: 'omit', cache: 'no-store', redirect: 'error'});
    if (!response.ok) return state;
    const value = await response.json();
    if (value?.version === 1) { state.likes = cleanLikes(value.likes); emit(); }
  } catch { /* Нет связи — оставляем прошлые числа. */ }
  return state;
}
// Ответ сервера на state/like/favorite/unfavorite.
export function applyCommunity(value, wallet) {
  state.likes = cleanLikes(value?.likes);
  state.liked = new Set((value?.liked || []).filter(id => ID.test(String(id))).map(String));
  state.favorites = new Set((value?.favorites || []).filter(a => ADDRESS.test(a)));
  state.wallet = wallet || null;
  emit();
  return state;
}

