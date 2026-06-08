/**
 * {@link OmnistonPay} — the wallet-agnostic entry point.
 *
 * The SDK never touches wallets. You pass addresses in and get quotes and
 * signable payloads out; connecting TonConnect / an EVM wallet and signing is
 * the integrator's responsibility.
 */
import { ExecutionPhase, Omniston, TradeStatus } from "@ston-fi/omniston-sdk";

import { isCrossChain, type ChainKey, type PayAsset } from "./assets";
import { OmnistonPayError, toOmnistonPayError } from "./errors";
import { encodeOrder, hexToBytes, parseOrderMessage } from "./evm-order";
import {
  DEFAULT_OMNISTON_WS,
  discloseSecret,
  registerSignedEvmOrder,
  trackOrder,
} from "./omniston";
import { getTonUsdPrice } from "./pricing";
import { computeQuote, type QuoteDeps } from "./quote";
import { buildSwap } from "./swap";
import { isValidTonAddress } from "./ton";
import { INPUT_TOKENS, OUTPUT_TOKENS, findAsset, toToken } from "./tokens";
import type {
  CreateSwapParams,
  GetQuoteParams,
  OmnistonPayConfig,
  Quote,
  Swap,
  Token,
} from "./types";

interface ResolvedConfig {
  defaultSlippagePercent: number;
  quoteTimeoutMs: number;
  integratorAddress?: string;
  integratorFeePips?: number;
}

export class OmnistonPay {
  private readonly omniston: Omniston;
  private readonly cfg: ResolvedConfig;

  constructor(config: OmnistonPayConfig = {}) {
    this.omniston = new Omniston({ apiUrl: config.omnistonApiUrl ?? DEFAULT_OMNISTON_WS });
    this.cfg = {
      defaultSlippagePercent: config.defaultSlippagePercent ?? 1,
      quoteTimeoutMs: config.quoteTimeoutMs ?? 12000,
      integratorAddress: config.integratorAddress,
      integratorFeePips: config.integratorFeePips,
    };
  }

  // ----------------------------------------------------------------- catalogue
  /** Every token you can pay WITH, including cross-chain EVM USDT. */
  listInputTokens(): Token[] {
    return INPUT_TOKENS;
  }

  /** Every token the recipient can RECEIVE (TON-side; delivered to a TON address). */
  listOutputTokens(): Token[] {
    return OUTPUT_TOKENS;
  }

  /** Resolve a token by id, or `undefined` if unknown. */
  getToken(id: string): Token | undefined {
    const asset = findAsset(id);
    return asset ? toToken(asset) : undefined;
  }

  /** Current TON price in USD (cached ~1 min). Handy for display. */
  getTonUsdPrice(): Promise<number> {
    return getTonUsdPrice();
  }

  // -------------------------------------------------------------------- quotes
  /**
   * Get swap parameters — "who gets how much". Returns a firm live quote, or a
   * live-price estimate when `allowEstimate` is set and no resolver answers.
   *
   * @throws OmnistonPayError — INVALID_AMOUNT, UNKNOWN_TOKEN, UNSUPPORTED_ROUTE,
   * NO_LIQUIDITY, QUOTE_TIMEOUT, NETWORK.
   */
  async getQuote(params: GetQuoteParams): Promise<Quote> {
    const { inAsset, outAsset, amount, slippage } = this.resolve(params);
    const deps = await this.deps();
    try {
      return await computeQuote(deps, {
        inAsset,
        outAsset,
        amount,
        slippagePercent: slippage,
        allowEstimate: params.allowEstimate ?? false,
      });
    } catch (err) {
      throw toOmnistonPayError(err, "NO_LIQUIDITY");
    }
  }

  // --------------------------------------------------------------------- swaps
  /**
   * Initiate a swap and return a wallet-ready payload to sign.
   *  - TON-source → `{ kind: "ton", tonConnect }` — send via TonConnect.
   *  - EVM-source → `{ kind: "evm", evm }` — sign `evm.typedData`, then settle.
   *
   * @throws OmnistonPayError — INVALID_AMOUNT, INVALID_ADDRESS, UNKNOWN_TOKEN,
   * UNSUPPORTED_ROUTE, NO_LIQUIDITY, BUILD_FAILED, NETWORK.
   */
  async createSwap(params: CreateSwapParams): Promise<Swap> {
    const { inAsset, outAsset, amount, slippage } = this.resolve(params);

    if (!params.senderAddress?.trim()) {
      throw new OmnistonPayError("INVALID_ADDRESS", "senderAddress is required");
    }
    if (!isValidTonAddress(params.recipientAddress)) {
      throw new OmnistonPayError(
        "INVALID_ADDRESS",
        "recipientAddress must be a valid TON address",
      );
    }

    const deps = await this.deps();
    try {
      return await buildSwap(deps, {
        inAsset,
        outAsset,
        amount,
        senderAddress: params.senderAddress.trim(),
        recipientAddress: params.recipientAddress.trim(),
        slippagePercent: slippage,
      });
    } catch (err) {
      throw toOmnistonPayError(err, "BUILD_FAILED");
    }
  }

  /**
   * Complete a cross-chain (EVM) swap after the wallet has signed the order.
   * Registers the signed gasless order, tracks its HTLC lifecycle, discloses the
   * secret once the destination position is ready, and resolves when the output
   * is delivered to the recipient (e.g. the proxy deposit).
   *
   * Run this from the context that holds `swap.evm.secret` (the page that built
   * the swap, or a backend that persisted it). Keep the connection open until it
   * resolves.
   */
  async settleEvmSwap(
    swap: Extract<Swap, { kind: "evm" }>,
    signatureHex: string,
    opts: { onUpdate?: (status: string) => void; timeoutMs?: number } = {},
  ): Promise<void> {
    const ctx = swap.evm;
    if (ctx.chain === "ton") throw new OmnistonPayError("UNSUPPORTED_ROUTE", "Not an EVM order");
    const chain = ctx.chain as Exclude<ChainKey, "ton">;
    const encodedOrder = encodeOrder(parseOrderMessage(ctx.typedData));
    const signature = hexToBytes(signatureHex);

    opts.onUpdate?.("registering");
    try {
      await registerSignedEvmOrder(this.omniston, {
        quoteId: ctx.quoteId,
        ownerEvmAddress: ctx.ownerSrcAddress,
        chain,
        encodedOrder,
        signature,
        orderExtension: ctx.orderExtension,
        serializedOrderDetails: ctx.serializedOrderDetails,
      });
    } catch (err) {
      throw toOmnistonPayError(err, "BUILD_FAILED");
    }

    await new Promise<void>((resolve, reject) => {
      const disclosed = new Set<number>();
      let settled = false;
      const finish = (err?: OmnistonPayError) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        sub.unsubscribe();
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(
        () => finish(new OmnistonPayError("QUOTE_TIMEOUT", "Cross-chain settlement timed out")),
        opts.timeoutMs ?? 300_000,
      );
      const sub = trackOrder(this.omniston, ctx.quoteId, ctx.ownerSrcAddress, chain).subscribe({
        next: async (event) => {
          if (settled || event.$case !== "order") return;
          const order = event.value;
          if (
            order.status === TradeStatus.TRADE_STATUS_CANCELLED ||
            order.status === TradeStatus.TRADE_STATUS_FAILED
          ) {
            return finish(new OmnistonPayError("BUILD_FAILED", `Cross-chain order ${order.status}`));
          }
          let complete = order.executions.length > 0;
          for (const ex of order.executions) {
            const phase = ex.outputPositionPhase;
            const ready =
              phase === ExecutionPhase.EXECUTION_PHASE_READY_FOR_PRIVATE_COMPLETION ||
              phase === ExecutionPhase.EXECUTION_PHASE_READY_FOR_PUBLIC_COMPLETION;
            if (ready && !disclosed.has(ex.index)) {
              disclosed.add(ex.index);
              opts.onUpdate?.("disclosing-secret");
              try {
                await discloseSecret(this.omniston, ctx.quoteId, ex.index, ctx.secret);
              } catch {
                disclosed.delete(ex.index); // retry on the next event
              }
            }
            if (ex.outputPositionPhase !== ExecutionPhase.EXECUTION_PHASE_COMPLETED) complete = false;
          }
          opts.onUpdate?.(order.status);
          if (complete || order.status === TradeStatus.TRADE_STATUS_FULLY_FILLED) finish();
        },
        error: (err) => finish(toOmnistonPayError(err, "NETWORK")),
      });
    });
  }

  /** Close the underlying Omniston WebSocket. Call when you're done. */
  close(): void {
    (this.omniston as unknown as { close?: () => void }).close?.();
  }

  // ------------------------------------------------------------------ internal
  private async deps(): Promise<QuoteDeps> {
    let tonUsd: number;
    try {
      tonUsd = await getTonUsdPrice();
    } catch {
      tonUsd = 0; // pricing is best-effort; USD display just degrades
    }
    return {
      omniston: this.omniston,
      tonUsd,
      integratorAddress: this.cfg.integratorAddress,
      integratorFeePips: this.cfg.integratorFeePips,
      quoteTimeoutMs: this.cfg.quoteTimeoutMs,
    };
  }

  private resolve(params: GetQuoteParams | CreateSwapParams): {
    inAsset: PayAsset;
    outAsset: PayAsset;
    amount: string;
    slippage: number;
  } {
    const inAsset = findAsset(params.from);
    if (!inAsset) throw new OmnistonPayError("UNKNOWN_TOKEN", `Unknown input token: ${params.from}`);
    const outAsset = findAsset(params.to);
    if (!outAsset) throw new OmnistonPayError("UNKNOWN_TOKEN", `Unknown output token: ${params.to}`);
    if (isCrossChain(outAsset)) {
      throw new OmnistonPayError(
        "UNSUPPORTED_ROUTE",
        "Output must be a TON-side token (cross-chain output is not supported).",
      );
    }
    const n = Number(params.amount);
    if (!params.amount || !Number.isFinite(n) || n <= 0) {
      throw new OmnistonPayError("INVALID_AMOUNT", `Invalid amount: ${params.amount}`);
    }
    const slippage = params.slippagePercent ?? this.cfg.defaultSlippagePercent;
    return { inAsset, outAsset, amount: params.amount, slippage };
  }
}
