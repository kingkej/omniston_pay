/**
 * Minimal TON helpers that avoid pulling in the full @ton/core library — the
 * demo only needs address validation and a hex→base64 BoC conversion for the
 * payloads Omniston returns.
 */

/** Convert a hex-encoded BoC (as Omniston returns) into base64 for TonConnect. */
export function hexToBase64(hex: string): string {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("Invalid hex payload");
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.substr(i * 2, 2), 16);
  }
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * Lightweight validity check for a TON address. Accepts both the user-friendly
 * base64url form (EQ…/UQ…/kQ…/0Q…, 48 chars) and the raw `wc:hex` form.
 */
export function isValidTonAddress(address: string): boolean {
  const value = address.trim();
  if (/^(-1|0):[0-9a-fA-F]{64}$/.test(value)) return true;
  if (/^[A-Za-z0-9_-]{48}$/.test(value) && /^(EQ|UQ|kQ|0Q|Ef|Uf)/.test(value)) {
    return true;
  }
  return false;
}

/** Default validity window for a TonConnect transaction (seconds from now). */
export function defaultValidUntil(secondsAhead = 360): number {
  return Math.floor(Date.now() / 1000) + secondsAhead;
}
