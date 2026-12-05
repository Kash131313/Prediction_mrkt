import { parseTokenAmount, parseTokenUnits, formatTokenAmount } from '../generated/native/token-amount.js';

export function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

export function unhex(value, length) {
  if (typeof value !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(value)
      || (length !== undefined && value.length !== length * 2)) throw new Error('INVALID_HEX');
  return Uint8Array.from(value.match(/../g), byte => parseInt(byte, 16));
}

export const utf8 = value => new TextEncoder().encode(value);
export const text = value => new TextDecoder('utf-8', { fatal: true }).decode(value);
export const random = length => crypto.getRandomValues(new Uint8Array(length));
export const digest = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

export function canonicalAddress(value, expectedDapp) {
  if (typeof value !== 'string') throw new Error('INVALID_ADDRESS');
  const normalized = value.trim().toLowerCase();
  if (/^0:[0-9a-f]{64}$/.test(normalized)) return normalized;
  const match = /^([0-9a-f]{64})::([0-9a-f]{64})$/.exec(normalized);
  if (!match || match[1] !== expectedDapp) throw new Error('INVALID_ADDRESS');
  return `0:${match[2]}`;
}

// All monetary values remain integers; never pass through Number or parseFloat.
export function parseUnits(value, decimals = 9) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18
      || typeof value !== 'string' || value.length > 100) throw new Error('INVALID_AMOUNT');
  const match = /^(0|[1-9]\d*)(?:\.(\d+))?$/.exec(value);
  if (!match || (match[2]?.length || 0) > decimals) throw new Error('INVALID_AMOUNT');
  if ([6, 9].includes(decimals)) {
    // The browser also accepts zero estimates; the original payment parser is
    // intentionally positive-only. Keep strict web input checks above it.
    if (!/[1-9]/.test(value)) return '0';
    try { return parseTokenAmount(value, decimals); } catch { throw new Error('INVALID_AMOUNT'); }
  }
  const result = BigInt(match[1]) * 10n ** BigInt(decimals)
    + BigInt((match[2] || '').padEnd(decimals, '0') || '0');
  if (result >= 2n ** 128n) throw new Error('INVALID_AMOUNT');
  return result.toString();
}

export function formatUnits(value, decimals = 9) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18
      || typeof value !== 'string' || !/^(0|[1-9]\d*)$/.test(value)
      || value.length > 39 || BigInt(value) >= 2n ** 128n) throw new Error('INVALID_AMOUNT');
  if (decimals === 0) return value;
  if ([6, 9].includes(decimals)) {
    try { parseTokenUnits(value); return formatTokenAmount(value, decimals); }
    catch { throw new Error('INVALID_AMOUNT'); }
  }
  const padded = value.padStart(decimals + 1, '0');
  const fraction = padded.slice(-decimals).replace(/0+$/, '');
  return padded.slice(0, -decimals) + (fraction ? `.${fraction}` : '');
}
