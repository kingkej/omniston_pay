/**
 * EVM cross-chain order encoding for registration.
 *
 * Omniston cross-chain orders are 1inch Limit Order Protocol v4 orders. The
 * `evmBuildOrderPayload` typed data carries an `Order` struct (8 static fields).
 * To register the SIGNED order we must submit its ABI encoding — which, for a
 * tuple of all-static members, is just each field as a 32-byte big-endian word
 * concatenated in declaration order.
 */

const ORDER_FIELDS = [
  "salt",
  "maker",
  "receiver",
  "makerAsset",
  "takerAsset",
  "makingAmount",
  "takingAmount",
  "makerTraits",
] as const;

export interface OrderMessage {
  salt: string;
  maker: string;
  receiver: string;
  makerAsset: string;
  takerAsset: string;
  makingAmount: string;
  takingAmount: string;
  makerTraits: string;
}

function word(value: string): string {
  // value is a 0x-hex string (uint256 or address); pad left to 32 bytes
  return BigInt(value).toString(16).padStart(64, "0");
}

/** ABI-encode the 1inch LOP Order struct → 256-byte Uint8Array. */
export function encodeOrder(message: OrderMessage): Uint8Array {
  const hex = ORDER_FIELDS.map((f) => word(message[f])).join("");
  return hexToBytes(hex);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith("0x") ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0) throw new Error("hex string has odd length");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.substr(i * 2, 2), 16);
  return out;
}

/** Parse the `Order` message out of an EIP-712 typed-data JSON string. */
export function parseOrderMessage(typedDataJson: string): OrderMessage {
  const td = JSON.parse(typedDataJson);
  const m = td.message;
  return {
    salt: m.salt,
    maker: m.maker,
    receiver: m.receiver,
    makerAsset: m.makerAsset,
    takerAsset: m.takerAsset,
    makingAmount: m.makingAmount,
    takingAmount: m.takingAmount,
    makerTraits: m.makerTraits,
  };
}
