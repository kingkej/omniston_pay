/**
 * omniston-pay — a wallet-agnostic SDK for paying in USDT (on TON or, where
 * liquidity allows, cross-chain from an EVM chain) and delivering the swap to
 * any TON address.
 *
 * The SDK produces quotes and signable payloads only. Wallet connection and
 * signing (TonConnect / an EVM wallet) belong to the integrator.
 *
 * ```ts
 * const pay = new OmnistonPay();
 * const tokensIn = pay.listInputTokens();
 * const quote = await pay.getQuote({ from: "usdt-ton", to: "ton-native", amount: "25" });
 * const swap = await pay.createSwap({
 *   from: "usdt-ton", to: "ton-native", amount: "25",
 *   senderAddress, recipientAddress,
 * });
 * // swap.kind === "ton" → tonConnectUI.sendTransaction(swap.tonConnect)
 * ```
 */
export { OmnistonPay } from "./client";
export { OmnistonPayError } from "./errors";
export type { OmnistonPayErrorCode } from "./errors";
export type {
  Token,
  Quote,
  QuoteSource,
  GetQuoteParams,
  CreateSwapParams,
  Swap,
  TonConnectMessage,
  EvmSwapContext,
  OmnistonPayConfig,
  ChainKey,
  ChainFamily,
} from "./types";
