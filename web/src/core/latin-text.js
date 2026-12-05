// Главное правило текста событий (12.11.2026, решение владельца): все буквы — только
// латиница (в том числе с ударениями: é, ü, ñ). Цифры, знаки препинания, символы,
// эмодзи и переносы строк разрешены. Те же диапазоны — в web/chain-core/src/market_creation.rs.
const LATIN=[[0x41,0x5a],[0x61,0x7a],[0xaa,0xaa],[0xba,0xba],[0xc0,0xd6],[0xd8,0xf6],[0xf8,0x2b8],[0x1d00,0x1dbf],[0x1e00,0x1eff],[0x2071,0x2071],[0x207f,0x207f],[0x2090,0x209c],[0x2160,0x2188],[0x2c60,0x2c7f],[0xa722,0xa7ff],[0xab30,0xab6f],[0xfb00,0xfb06],[0xff21,0xff3a],[0xff41,0xff5a]];
const latin=code=>LATIN.some(([a,b])=>code>=a&&code<=b);
export function isLatinText(text){for(const ch of String(text))if(/\p{Alphabetic}/u.test(ch)&&!latin(ch.codePointAt(0)))return false;return true;}
// Длина в знаках, как считает контракт (_utf8Length), а не в единицах JavaScript.
export const textLength=text=>[...String(text)].length;
