/**
 * Amount / formatting helpers shared by the SDK and the demo UI.
 *
 * All on-chain amounts are handled as integer strings in the asset's smallest
 * unit ("base units" — nanotons for TON, 1e6 for USDT, …). We never do math on
 * floats for money; conversions to/from human-readable values happen only at
 * the edges.
 */

/** Convert a human-readable decimal string/number into integer base units. */
export function toBaseUnits(amount: string | number, decimals: number): bigint {
  const str = typeof amount === "number" ? amount.toString() : amount.trim();
  if (!str || str === "." || Number.isNaN(Number(str))) return 0n;

  const negative = str.startsWith("-");
  const clean = negative ? str.slice(1) : str;
  const [whole, fraction = ""] = clean.split(".");
  const paddedFraction = (fraction + "0".repeat(decimals)).slice(0, decimals);
  const combined = `${whole || "0"}${paddedFraction}`.replace(/^0+(?=\d)/, "");
  const value = BigInt(combined || "0");
  return negative ? -value : value;
}

/** Convert integer base units into a human-readable decimal string. */
export function fromBaseUnits(units: bigint | string, decimals: number): string {
  const value = typeof units === "string" ? BigInt(units || "0") : units;
  const negative = value < 0n;
  const abs = (negative ? -value : value).toString().padStart(decimals + 1, "0");
  const whole = abs.slice(0, abs.length - decimals);
  const fraction = abs.slice(abs.length - decimals).replace(/0+$/, "");
  const text = fraction ? `${whole}.${fraction}` : whole;
  return negative ? `-${text}` : text;
}

/** Pretty-print a base-unit amount with a sensible number of decimals. */
export function formatAmount(
  units: bigint | string,
  decimals: number,
  maxFractionDigits = 6,
): string {
  const human = fromBaseUnits(units, decimals);
  const num = Number(human);
  if (!Number.isFinite(num)) return human;
  const fractionDigits = num >= 1000 ? 2 : num >= 1 ? 4 : maxFractionDigits;
  return num.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: fractionDigits,
  });
}

/** Format a USD value. */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "$0.00";
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: value >= 1000 ? 0 : 2,
  });
}

/** Shorten an address for display: EQAc…DvF */
export function shortenAddress(address: string, head = 4, tail = 4): string {
  if (!address) return "";
  if (address.length <= head + tail + 1) return address;
  return `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** Percentage from pips (1 pip = 1/1_000_000 = 0.0001%). */
export function pipsToPercent(pips: number): number {
  return pips / 10_000;
}

export function percentToPips(percent: number): number {
  return Math.round(percent * 10_000);
}
