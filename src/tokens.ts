/**
 * Public token catalogue. Maps the internal asset list to the wallet-agnostic
 * {@link Token} shape and splits it into the input and output sets.
 */
import { CHAINS, PAY_ASSETS, isCrossChain, type PayAsset } from "./assets";
import type { Token } from "./types";

export function toToken(a: PayAsset): Token {
  return {
    id: a.id,
    symbol: a.symbol,
    name: a.name,
    decimals: a.decimals,
    chain: a.chain,
    chainFamily: CHAINS[a.chain].family,
    address: a.contract,
    crossChain: isCrossChain(a),
    icon: a.icon,
  };
}

/** Everything you can pay WITH — TON, TON jettons, and cross-chain EVM USDT. */
export const INPUT_TOKENS: Token[] = PAY_ASSETS.map(toToken);

/** Everything the recipient can RECEIVE — TON-side assets only (delivered to a
 *  TON address). Cross-chain output is not supported yet. */
export const OUTPUT_TOKENS: Token[] = PAY_ASSETS.filter((a) => !isCrossChain(a)).map(toToken);

export function findAsset(id: string): PayAsset | undefined {
  return PAY_ASSETS.find((a) => a.id === id);
}
