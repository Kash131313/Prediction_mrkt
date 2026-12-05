// address.js — единый формат адресов для UI.
// Пользователю показываем SDK 3.0: dapp_id::account_id.
// В Rust/ABI при необходимости нормализуем в 0:account_id.

// PM5 v2 (задеплоен 31.07.2026 взамен сломанного прежнего PM5) — см. PM5.md §24
export const DAPP_ID = "815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8";

export function extractAccountId(address = "") {
  const value = String(address || "").trim();
  if (value.includes("::")) return value.split("::")[1] || "";
  if (value.startsWith("0:")) return value.slice(2);
  return value;
}

export function isAccountId(value = "") {
  return /^[0-9a-fA-F]{64}$/.test(String(value || "").trim());
}

export function isLegacyAddress(address = "") {
  return /^0:[0-9a-fA-F]{64}$/.test(String(address || "").trim());
}

export function isSdk3Address(address = "") {
  return /^[0-9a-fA-F]{64}::[0-9a-fA-F]{64}$/.test(String(address || "").trim());
}

export function isAddress(address = "") {
  return isLegacyAddress(address) || isSdk3Address(address);
}

export function toLegacyAddress(address = "") {
  const accountId = extractAccountId(address);
  return isAccountId(accountId) ? `0:${accountId}` : String(address || "").trim();
}

export function toSdk3Address(address = "") {
  const accountId = extractAccountId(address);
  return isAccountId(accountId) ? `${DAPP_ID}::${accountId}` : String(address || "").trim();
}

export function shortAddress(address = "", head = 10, tail = 8) {
  const sdk3 = toSdk3Address(address);
  if (sdk3.length <= head + tail + 1) return sdk3;
  return `${sdk3.slice(0, head)}…${sdk3.slice(-tail)}`;
}


