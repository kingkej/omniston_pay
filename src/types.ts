import type { ChainKey } from "./assets";

export type { ChainKey } from "./assets";
export type ChainFamily = "ton" | "evm";

/** A token the SDK can swap from or to. */
export interface Token {
  /** Stable id used everywhere in the SDK, e.g. "usdt-ton", "usdt-bnb". */
  id: string;
  symbol: string;
  name: string;
  decimals: number;
  chain: ChainKey;
  chainFamily: ChainFamily;
  /** Token contract (jetton master on TON, ERC-20 on EVM). Absent = native coin. */
  address?: string;
  /** True when paying with this token is a cross-chain (EVM → TON) swap. */
  crossChain: boolean;
  /** Inline SVG glyph, handy for UIs. */
  icon: string;
}

/** Where a quote's numbers came from. */
export type QuoteSource = "live" | "estimate";

export interface GetQuoteParams {
  /** Input token id (see {@link OmnistonPay.listInputTokens}). */
  from: string;
  /** Output token id (see {@link OmnistonPay.listOutputTokens}). */
  to: string;
  /** Human-readable input amount, e.g. "25" or "25.5". */
  amount: string;
  /** Slippage tolerance in percent. Default 1. */
  slippagePercent?: number;
  /**
   * If true, return a live-price ESTIMATE when no resolver answers instead of
   * throwing NO_LIQUIDITY. Use for input previews, never to settle a payment.
   * Default false.
   */
  allowEstimate?: boolean;
}

/** Normalised swap parameters — "who gets how much". */
export interface Quote {
  source: QuoteSource;
  from: Token;
  to: Token;

  /** Input amount in base units (string) and human-readable. */
  amountIn: string;
  amountInReadable: string;
  /** Net output the recipient receives. */
  amountOut: string;
  amountOutReadable: string;
  /** Worst-case output after slippage. */
  minAmountOut: string;
  minAmountOutReadable: string;

  /** Output tokens per 1 input token. */
  rate: number;
  priceImpactPercent: number;
  slippagePercent: number;

  /** Protocol + integrator fees, in output base units. */
  feeOut: string;
  feeOutReadable: string;
  /** Source-chain gas budget in nanoTON (TON-source swaps only). */
  networkFeeTon?: string;

  /** USD valuations for display. */
  amountInUsd: number;
  amountOutUsd: number;

  /** Resolver that produced a live quote. */
  resolver?: string;
  /** Omniston quote id (live quotes only). */
  quoteId?: string;
  /** Unix seconds after which this quote should be refreshed. */
  expiresAt: number;
}

export interface CreateSwapParams {
  from: string;
  to: string;
  amount: string;
  /** Address that sends the swap on the INPUT chain (TON or EVM). */
  senderAddress: string;
  /** Address that receives the OUTPUT on TON. */
  recipientAddress: string;
  slippagePercent?: number;
}

/** A message ready for TonConnect's `sendTransaction`. */
export interface TonConnectMessage {
  address: string;
  /** nanoTON, as a string. */
  amount: string;
  /** base64 BoC, or omitted for a plain transfer. */
  payload?: string;
  stateInit?: string;
}

/** Context an integrator must keep to register/settle a signed EVM order. */
export interface EvmSwapContext {
  quoteId: string;
  chain: ChainKey;
  /** The EVM address that signs/owns the order (the maker). */
  ownerSrcAddress: string;
  /** EIP-155 chain id the wallet must be on to sign. */
  chainId: number;
  /** EIP-712 typed data (JSON string) for `eth_signTypedData_v4`. */
  typedData: string;
  /** Copy verbatim into the signed-order registration. */
  orderExtension: Uint8Array;
  /** Serialized order details (for registration), when provided by Omniston. */
  serializedOrderDetails?: Uint8Array;
  /** Raw HTLC secret — PERSIST securely; needed later to claim the output. */
  secret: Uint8Array;
  /** Committed secret hash (already embedded in the order). */
  secretHash: Uint8Array;
}

/** Result of {@link OmnistonPay.createSwap}: a wallet-ready payload to sign. */
export type Swap =
  | {
      kind: "ton";
      /** Pass straight to `tonConnectUI.sendTransaction(...)`. */
      tonConnect: { validUntil: number; messages: TonConnectMessage[] };
      quote: Quote;
    }
  | {
      kind: "evm";
      /** Sign `evm.typedData` with the EVM wallet, then settle (see docs). */
      evm: EvmSwapContext;
      quote: Quote;
    };

/** Client configuration. */
export interface OmnistonPayConfig {
  /** Omniston WebSocket endpoint. Default `wss://omni-ws.ston.fi`. */
  omnistonApiUrl?: string;
  /** Integrator address that receives integrator fees (optional). */
  integratorAddress?: string;
  /** Integrator fee in pips (1/1,000,000). Optional. */
  integratorFeePips?: number;
  /** Default slippage tolerance in percent. Default 1. */
  defaultSlippagePercent?: number;
  /** How long to wait for a firm quote before giving up (ms). Default 12000. */
  quoteTimeoutMs?: number;
}
