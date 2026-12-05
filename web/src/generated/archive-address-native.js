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

export function toSdk3Address(address = "") {
  const accountId = extractAccountId(address);
  return isAccountId(accountId) ? `${DAPP_ID}::${accountId}` : String(address || "").trim();
}
