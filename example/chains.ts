import type { ChainKey } from "omniston-pay";

/** Display metadata for chains — the SDK exposes `token.chain`/`chainFamily`,
 *  the UI owns colours, labels, and EVM chain ids for wallet switching. */
export const CHAIN_META: Record<ChainKey, { name: string; badge: string; color: string; evmChainId?: number }> = {
  ton: { name: "TON", badge: "TON", color: "#0098EA" },
  polygon: { name: "Polygon", badge: "POLYGON", color: "#8247E5", evmChainId: 137 },
  ethereum: { name: "Ethereum", badge: "ETH", color: "#627EEA", evmChainId: 1 },
  bnb: { name: "BNB Chain", badge: "BNB", color: "#F0B90B", evmChainId: 56 },
  base: { name: "Base", badge: "BASE", color: "#2151F5", evmChainId: 8453 },
};
