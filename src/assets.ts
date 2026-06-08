/**
 * Catalogue of supported pay-in assets and the single pay-out asset (TON).
 *
 * Each pay-in asset knows how to describe itself as an Omniston `AssetId`
 * (chain + token), so the rest of the SDK never hard-codes chain handling.
 */
import type { AssetId } from "@ston-fi/omniston-sdk";

export type ChainKey = "ton" | "polygon" | "ethereum" | "bnb" | "base";

export interface ChainMeta {
  key: ChainKey;
  /** Human label shown in the UI. */
  name: string;
  /** Whether settlement on this chain is a TON-native swap (TonConnect) or an
   *  EVM cross-chain order (EVM wallet). */
  family: "ton" | "evm";
  /** Short badge text. */
  badge: string;
  /** Accent colour used for the chain badge. */
  color: string;
  /** EIP-155 chain id (EVM chains only). */
  evmChainId?: number;
}

export const CHAINS: Record<ChainKey, ChainMeta> = {
  ton: { key: "ton", name: "TON", family: "ton", badge: "TON", color: "#0098EA" },
  polygon: { key: "polygon", name: "Polygon", family: "evm", badge: "POLYGON", color: "#8247E5", evmChainId: 137 },
  ethereum: { key: "ethereum", name: "Ethereum", family: "evm", badge: "ETH", color: "#627EEA", evmChainId: 1 },
  bnb: { key: "bnb", name: "BNB Chain", family: "evm", badge: "BNB", color: "#F0B90B", evmChainId: 56 },
  base: { key: "base", name: "Base", family: "evm", badge: "BASE", color: "#2151F5", evmChainId: 8453 },
};

export interface PayAsset {
  /** Stable id used by the UI. */
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  chain: ChainKey;
  /** Token contract (jetton master on TON, ERC-20 on EVM). Undefined = native. */
  contract?: string;
  /** Inline SVG token glyph. */
  icon: string;
  /** Rough USD price used by the fallback estimator (stable-coins ≈ 1). */
  usdPrice?: number;
}

// USDT token icon (Tether) and TON icon as compact inline SVGs.
const ICON_USDT = `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="16" cy="16" r="16" fill="#26A17B"/><path fill="#fff" d="M17.9 17.4c-.1 0-.6.04-1.7.04-.9 0-1.5-.02-1.7-.04-3.3-.14-5.7-.72-5.7-1.4 0-.68 2.4-1.26 5.7-1.4v2.23c.2.02.85.06 1.72.06 1.04 0 1.53-.05 1.68-.06V14.6c3.3.14 5.7.72 5.7 1.4 0 .68-2.4 1.26-5.7 1.4Zm0-3.03v-2h4.6V9.3H9.5v3.06h4.6v2c-3.74.17-6.55.91-6.55 1.8 0 .89 2.81 1.63 6.55 1.8v6.4h3.8v-6.4c3.73-.17 6.54-.91 6.54-1.8 0-.89-2.8-1.63-6.54-1.8Z"/></svg>`;
const ICON_TON = `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="16" cy="16" r="16" fill="#0098EA"/><path fill="#fff" d="M21.6 9.3H10.4c-2 0-3.3 2.2-2.3 4l6.9 12c.4.7 1.5.7 1.9 0l6.9-12c1-1.8-.3-4-2.3-4Zm-6.7 12.4-1.5-2.9-3.6-6.4c-.2-.4.1-1 .6-1h4.5v10.3Zm7.1-9.3-3.6 6.4-1.5 2.9V11.4h4.5c.5 0 .8.6.6 1Z"/></svg>`;

/** Generic glyph for jettons we don't ship a bespoke logo for: a coloured disc
 *  with the token's initials. Kept id-free so many can coexist inline. */
function letterIcon(symbol: string, color: string): string {
  const text = symbol.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "?";
  const size = text.length > 1 ? 12 : 14;
  return `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg"><circle cx="16" cy="16" r="16" fill="${color}"/><text x="16" y="16" dy="0.36em" text-anchor="middle" font-family="Inter, sans-serif" font-weight="700" font-size="${size}" fill="#fff">${text}</text></svg>`;
}

/** The asset every payment is delivered in. */
export const TON: PayAsset = {
  id: "ton-native",
  symbol: "TON",
  name: "Toncoin",
  decimals: 9,
  chain: "ton",
  icon: ICON_TON,
};

/** Pay-in options the user can choose from. */
export const PAY_ASSETS: PayAsset[] = [
  // ---- On TON ---------------------------------------------------------------
  {
    id: "usdt-ton",
    symbol: "USD₮",
    name: "Tether USD · TON",
    decimals: 6,
    chain: "ton",
    contract: "EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs",
    icon: ICON_USDT,
    usdPrice: 1,
  },
  TON,
  {
    id: "not-ton",
    symbol: "NOT",
    name: "Notcoin · TON",
    decimals: 9,
    chain: "ton",
    contract: "EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT",
    icon: letterIcon("NOT", "#0a0a0a"),
    usdPrice: 0.000374,
  },
  {
    id: "dogs-ton",
    symbol: "DOGS",
    name: "Dogs · TON",
    decimals: 9,
    chain: "ton",
    contract: "EQCvxJy4eG8hyHBFsZ7eePxrRsUQSFE_jpptRAYBmcG_DOGS",
    icon: letterIcon("DOGS", "#e8a13a"),
    usdPrice: 0.0000394,
  },
  {
    id: "ston-ton",
    symbol: "STON",
    name: "STON · TON",
    decimals: 9,
    chain: "ton",
    contract: "EQA2kCVNwVsil2EM2mB0SkXytxCqQjS4mttjDpnXmwG9T6bO",
    icon: letterIcon("ST", "#1b8de0"),
    usdPrice: 0.507,
  },
  {
    id: "cati-ton",
    symbol: "CATI",
    name: "Catizen · TON",
    decimals: 9,
    chain: "ton",
    contract: "EQD-cvR0Nz6XAyRBvbhz-abTrRC6sI5tvHvvpeQraV9UAAD7",
    icon: letterIcon("CA", "#f0762b"),
    usdPrice: 0.046,
  },
  {
    id: "jusdt-ton",
    symbol: "jUSDT",
    name: "Bridged USDT · TON",
    decimals: 6,
    chain: "ton",
    contract: "EQBynBO23ywHy_CgarY9NK9FTz0yDsG82PtcbSTQgGoXwiuA",
    icon: letterIcon("jU", "#26A17B"),
    usdPrice: 1,
  },
  // ---- Cross-chain (EVM → TON) ---------------------------------------------
  {
    // Polygon: USDT (0xc2132…) is dry on Omniston; pUSD fills (resolver Arbiter).
    id: "pusd-polygon",
    symbol: "pUSD",
    name: "pUSD · Polygon",
    decimals: 6,
    chain: "polygon",
    contract: "0xC011a7E12a19f7B1f670d46F03B03f3342E82DFB",
    icon: letterIcon("pU", "#8247E5"),
    usdPrice: 1,
  },
  {
    id: "usdt-ethereum",
    symbol: "USDT",
    name: "Tether USD · Ethereum",
    decimals: 6,
    chain: "ethereum",
    contract: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
    icon: ICON_USDT,
    usdPrice: 1,
  },
  {
    id: "usdt-bnb",
    symbol: "USDT",
    name: "Tether USD · BNB Chain",
    decimals: 18,
    chain: "bnb",
    contract: "0x55d398326f99059fF775485246999027B3197955",
    icon: ICON_USDT,
    usdPrice: 1,
  },
];

export function getAsset(id: string): PayAsset {
  const asset = PAY_ASSETS.find((a) => a.id === id);
  if (!asset) throw new Error(`Unknown asset: ${id}`);
  return asset;
}

/** True when paying in this asset is a cross-chain (EVM → TON) flow. */
export function isCrossChain(asset: PayAsset): boolean {
  return CHAINS[asset.chain].family === "evm";
}

/** Build the Omniston AssetId for a pay-in asset. */
export function toAssetId(asset: PayAsset): AssetId {
  if (asset.chain === "ton") {
    return {
      chain: {
        $case: "ton",
        value: {
          kind: asset.contract
            ? { $case: "jetton", value: asset.contract }
            : { $case: "native", value: {} },
        },
      },
    };
  }
  // EVM chains
  return {
    chain: {
      $case: asset.chain,
      value: {
        kind: asset.contract
          ? { $case: "erc20", value: asset.contract }
          : { $case: "native", value: {} },
      },
    },
  };
}

/** AssetId for the pay-out asset (native TON). */
export function tonAssetId(): AssetId {
  return { chain: { $case: "ton", value: { kind: { $case: "native", value: {} } } } };
}
