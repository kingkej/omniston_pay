/**
 * Quote computation: normalise an Omniston RFQ (or a live-price estimate) into
 * the public {@link Quote} shape.
 */
import type { Omniston } from "@ston-fi/omniston-sdk";

import { TON, type PayAsset } from "./assets";
import { fromBaseUnits, pipsToPercent, toBaseUnits } from "./format";
import { requestQuote } from "./omniston";
import { toToken } from "./tokens";
import type { Quote } from "./types";

const TON_DECIMALS = TON.decimals;

export interface QuoteDeps {
  omniston: Omniston;
  tonUsd: number;
  integratorAddress?: string;
  integratorFeePips?: number;
  quoteTimeoutMs: number;
}

/** USD price of one unit of an asset (TON falls back to the live TON price). */
function assetUsd(asset: PayAsset, tonUsd: number): number {
  return asset.usdPrice ?? tonUsd;
}

function readable(units: string, decimals: number): string {
  return fromBaseUnits(units, decimals);
}

function expiresIn(seconds: number): number {
  return Math.floor(Date.now() / 1000) + seconds;
}

export interface ComputeQuoteOptions {
  inAsset: PayAsset;
  outAsset: PayAsset;
  /** Human-readable input amount. */
  amount: string;
  slippagePercent: number;
  /** Fall back to a live-price estimate instead of throwing on no liquidity. */
  allowEstimate: boolean;
}

/**
 * Resolve a {@link Quote}. Tries a firm Omniston quote first; if none and
 * `allowEstimate` is set, returns a live-price estimate; otherwise rethrows the
 * underlying error for the client to map.
 */
export async function computeQuote(deps: QuoteDeps, opts: ComputeQuoteOptions): Promise<Quote> {
  const { inAsset, outAsset, amount, slippagePercent, allowEstimate } = opts;
  const amountHuman = Number(amount);
  const inputUnits = toBaseUnits(amount, inAsset.decimals).toString();
  const inputUsd = amountHuman * assetUsd(inAsset, deps.tonUsd);

  // Same asset on both sides → a direct transfer, no swap, no resolver.
  if (inAsset.id === outAsset.id) {
    return directQuote(inAsset, outAsset, inputUnits, amountHuman, slippagePercent, inputUsd);
  }

  try {
    const q = await requestQuote(deps.omniston, {
      inputAsset: inAsset,
      outputAsset: outAsset,
      inputUnits,
      slippagePercent,
      integratorAddress: deps.integratorAddress,
      integratorFeePips: deps.integratorFeePips,
      timeoutMs: deps.quoteTimeoutMs,
    });
    return normalizeLiveQuote(q, inAsset, outAsset, amountHuman, deps.tonUsd, slippagePercent);
  } catch (err) {
    if (!allowEstimate) throw err;
    return estimateQuote(inAsset, outAsset, inputUnits, amountHuman, slippagePercent, inputUsd, deps.tonUsd);
  }
}

/** Normalise a firm Omniston quote into the public {@link Quote} shape. */
export function normalizeLiveQuote(
  q: Awaited<ReturnType<typeof requestQuote>>,
  inAsset: PayAsset,
  outAsset: PayAsset,
  amountHuman: number,
  tonUsd: number,
  slippagePercent: number,
): Quote {
  const outputUnits = q.outputUnits;
  const minOutputUnits =
    q.settlementData.$case === "swap" ? q.settlementData.value.minOutputAmount : outputUnits;
  const appliedSlippage =
    q.settlementData.$case === "swap"
      ? pipsToPercent(q.settlementData.value.recommendedSlippagePips) || slippagePercent
      : slippagePercent;

  const inHuman = amountHuman;
  const outHuman = Number(readable(outputUnits, outAsset.decimals));
  const rate = inHuman > 0 ? outHuman / inHuman : 0;
  const fairRate = assetUsd(inAsset, tonUsd) / assetUsd(outAsset, tonUsd);
  const priceImpactPercent = fairRate > 0 ? Math.max(0, ((fairRate - rate) / fairRate) * 100) : 0;

  return {
    source: "live",
    from: toToken(inAsset),
    to: toToken(outAsset),
    amountIn: q.inputUnits,
    amountInReadable: readable(q.inputUnits, inAsset.decimals),
    amountOut: outputUnits,
    amountOutReadable: readable(outputUnits, outAsset.decimals),
    minAmountOut: minOutputUnits,
    minAmountOutReadable: readable(minOutputUnits, outAsset.decimals),
    rate,
    priceImpactPercent,
    slippagePercent: appliedSlippage,
    feeOut: q.protocolFeeUnits || "0",
    feeOutReadable: readable(q.protocolFeeUnits || "0", outAsset.decimals),
    networkFeeTon: q.gasBudget,
    amountInUsd: inHuman * assetUsd(inAsset, tonUsd),
    amountOutUsd: outHuman * assetUsd(outAsset, tonUsd),
    resolver: q.resolverName,
    quoteId: q.quoteId,
    expiresAt: expiresIn(60),
  };
}

function directQuote(
  inAsset: PayAsset,
  outAsset: PayAsset,
  inputUnits: string,
  _amountHuman: number,
  slippagePercent: number,
  inputUsd: number,
): Quote {
  return {
    source: "live",
    from: toToken(inAsset),
    to: toToken(outAsset),
    amountIn: inputUnits,
    amountInReadable: readable(inputUnits, inAsset.decimals),
    amountOut: inputUnits,
    amountOutReadable: readable(inputUnits, outAsset.decimals),
    minAmountOut: inputUnits,
    minAmountOutReadable: readable(inputUnits, outAsset.decimals),
    rate: 1,
    priceImpactPercent: 0,
    slippagePercent,
    feeOut: "0",
    feeOutReadable: "0",
    networkFeeTon: toBaseUnits("0.05", TON_DECIMALS).toString(),
    amountInUsd: inputUsd,
    amountOutUsd: inputUsd,
    expiresAt: expiresIn(120),
  };
}

function estimateQuote(
  inAsset: PayAsset,
  outAsset: PayAsset,
  inputUnits: string,
  amountHuman: number,
  slippagePercent: number,
  inputUsd: number,
  tonUsd: number,
): Quote {
  const protocolFeeRate = 0.0025; // ~0.25% aggregate
  const outUsd = assetUsd(outAsset, tonUsd);
  const grossOut = outUsd > 0 ? inputUsd / outUsd : 0;
  const netOut = grossOut * (1 - protocolFeeRate);
  const d = outAsset.decimals;
  const outputUnits = toBaseUnits(netOut.toFixed(d), d).toString();
  const minOutputUnits = toBaseUnits((netOut * (1 - slippagePercent / 100)).toFixed(d), d).toString();
  const feeUnits = toBaseUnits((grossOut * protocolFeeRate).toFixed(d), d).toString();

  return {
    source: "estimate",
    from: toToken(inAsset),
    to: toToken(outAsset),
    amountIn: inputUnits,
    amountInReadable: readable(inputUnits, inAsset.decimals),
    amountOut: outputUnits,
    amountOutReadable: readable(outputUnits, d),
    minAmountOut: minOutputUnits,
    minAmountOutReadable: readable(minOutputUnits, d),
    rate: amountHuman > 0 ? netOut / amountHuman : 0,
    priceImpactPercent: 0.1,
    slippagePercent,
    feeOut: feeUnits,
    feeOutReadable: readable(feeUnits, d),
    networkFeeTon: toBaseUnits("0.18", TON_DECIMALS).toString(),
    amountInUsd: inputUsd,
    amountOutUsd: netOut * outUsd,
    expiresAt: expiresIn(45),
  };
}
