// Convert the user's decimal text to exact smallest units before signing.
export function parseTokenAmount(text, decimals) {
  if (![6, 9].includes(decimals) || !/^[0-9]+(?:\.[0-9]+)?$/.test(text) || text.length > 60) {
    throw new Error("Invalid amount");
  }
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) throw new Error("Too many decimal places");
  const units = BigInt(whole + fraction.padEnd(decimals, "0"));
  if (units <= 0n || units > (1n << 128n) - 1n) throw new Error("Amount out of range");
  return units.toString();
}

export function parseTokenUnits(units) {
  if (typeof units !== "string" || !/^(?:0|[1-9][0-9]*)$/.test(units)
      || units.length > 39 || BigInt(units) > (1n << 128n) - 1n) throw new Error("Invalid amount");
  return BigInt(units);
}

export function formatTokenAmount(units, decimals) {
  if (![6, 9].includes(decimals)) throw new Error("Invalid currency scale");
  parseTokenUnits(units);
  if (units === "0") return "0";
  const padded = units.padStart(decimals + 1, "0");
  const fraction = padded.slice(-decimals).replace(/0+$/, "");
  return padded.slice(0, -decimals) + (fraction ? `.${fraction}` : "");
}
