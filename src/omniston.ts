/**
 * Low-level wrapper around `@ston-fi/omniston-sdk`. Stateless helpers that take
 * an {@link Omniston} instance (the client owns its lifecycle) and speak the
 * SDK's own types. Normalisation into the public {@link Quote}/{@link Swap}
 * shapes happens one layer up in `quote.ts` / `swap.ts`.
 */
import {
  Omniston,
  type ChainAddress,
  type EvmOrderPayloadResponse,
  type HashingFunction,
  type Quote as OmniQuote,
  type QuoteRequest,
  type SettlementParams,
  type TonTransaction,
} from "@ston-fi/omniston-sdk";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { isCrossChain, toAssetId, type ChainKey, type PayAsset } from "./assets";
import { percentToPips } from "./format";

export const DEFAULT_OMNISTON_WS = "wss://omni-ws.ston.fi";

export interface RfqOptions {
  inputAsset: PayAsset;
  outputAsset: PayAsset;
  /** Input amount in base units. */
  inputUnits: string;
  slippagePercent: number;
  integratorAddress?: string;
  integratorFeePips?: number;
  /** How long to wait for the first firm quote before giving up (ms). */
  timeoutMs?: number;
}

/**
 * Request a quote for "inputAsset → outputAsset" and resolve with the first firm
 * quote the resolver network returns. Rejects (`No resolver…` / `timed out`) so
 * the caller can map to a typed error or fall back to an estimate.
 */
export function requestQuote(omniston: Omniston, opts: RfqOptions): Promise<OmniQuote> {
  const { inputAsset, outputAsset, inputUnits, slippagePercent, timeoutMs = 12000 } = opts;

  const settlementParams: SettlementParams[] = [
    {
      params: {
        $case: "swap",
        value: {
          maxPriceSlippagePips: percentToPips(slippagePercent),
          flexibleIntegratorFee: true,
        },
      },
    },
  ];
  // Cross-chain (EVM ↔ TON) settles as an HTLC order, so also accept that method.
  if (isCrossChain(inputAsset) || isCrossChain(outputAsset)) {
    settlementParams.push({ params: { $case: "order", value: {} } });
  }

  const request: QuoteRequest = {
    inputAsset: toAssetId(inputAsset),
    outputAsset: toAssetId(outputAsset),
    amount: { $case: "inputUnits", value: inputUnits },
    settlementParams,
    ...(opts.integratorAddress
      ? { integratorAddress: tonChainAddress(opts.integratorAddress) }
      : {}),
    ...(opts.integratorFeePips ? { integratorFeePips: opts.integratorFeePips } : {}),
  };

  return new Promise<OmniQuote>((resolve, reject) => {
    let settled = false;
    let sawNoQuote = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      sub.unsubscribe();
      reject(new Error(sawNoQuote ? "No resolver could quote this route" : "Omniston quote timed out"));
    }, timeoutMs);

    const sub = omniston.requestForQuote(request).subscribe({
      next: (event) => {
        if (settled) return;
        if (event.$case === "quoteUpdated") {
          settled = true;
          clearTimeout(timer);
          sub.unsubscribe();
          resolve(event.value);
        } else if (event.$case === "noQuote") {
          // `noQuote` is NOT terminal — a resolver may come online later. Keep the
          // RFQ open (like omniston.ston.fi does) and let the timeout decide.
          sawNoQuote = true;
        }
      },
      error: (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    });
  });
}

function tonChainAddress(value: string): ChainAddress {
  return { chain: { $case: "ton", value } };
}

/**
 * Build the TON transaction that settles a quote, delivering the output to
 * `destinationAddress`. Returned messages are ready for TonConnect.
 */
export function buildTonSwap(
  omniston: Omniston,
  quoteId: string,
  senderAddress: string,
  destinationAddress: string,
): Promise<TonTransaction> {
  return omniston.tonBuildSwap({
    quoteId,
    transferSrcAddress: tonChainAddress(senderAddress),
    traderDstAddress: tonChainAddress(destinationAddress),
    gasExcessAddress: tonChainAddress(senderAddress),
    refundSrcAddress: tonChainAddress(senderAddress),
  });
}

function randomSecret(): Uint8Array {
  const s = new Uint8Array(32);
  globalThis.crypto.getRandomValues(s);
  return s;
}

/** Hash an HTLC secret with the function the order quote requires. */
function hashSecret(secret: Uint8Array, fn: HashingFunction | undefined): Uint8Array {
  return fn === "HASHING_FUNCTION_SHA256" ? sha256(secret) : keccak_256(secret);
}

export interface EvmOrderResult {
  response: EvmOrderPayloadResponse;
  secret: Uint8Array;
  secretHash: Uint8Array;
}

/**
 * Build an unsigned EVM cross-chain order (EIP-712 typed data) the owner's EVM
 * wallet signs to open the HTLC position.
 *
 * The EVM order builder only accepts *provided* secret hashes. We generate a
 * random 32-byte secret, hash it with the quote's `htlcHashingFunction`
 * (keccak256 for EVM), commit the hash, and return the raw secret so the caller
 * can persist it (needed later to disclose and claim).
 */
export async function buildEvmOrder(
  omniston: Omniston,
  quoteId: string,
  ownerEvmAddress: string,
  chain: Exclude<ChainKey, "ton">,
  destinationTon: string,
  hashingFunction?: HashingFunction,
): Promise<EvmOrderResult> {
  const secret = randomSecret();
  const secretHash = hashSecret(secret, hashingFunction);
  const response = await omniston.evmBuildOrderPayload({
    quoteId,
    ownerSrcAddress: { chain: { $case: chain, value: ownerEvmAddress } },
    traderDstAddress: tonChainAddress(destinationTon),
    htlcSecrets: { secretMode: { $case: "provided", value: { hashes: [secretHash] } } },
  });
  return { response, secret, secretHash };
}

// ---------------------------------------------------------------- settlement

/** Register a signed gasless EVM order so a resolver can fill it. */
export async function registerSignedEvmOrder(
  omniston: Omniston,
  opts: {
    quoteId: string;
    ownerEvmAddress: string;
    chain: Exclude<ChainKey, "ton">;
    encodedOrder: Uint8Array;
    signature: Uint8Array;
    orderExtension: Uint8Array;
    serializedOrderDetails?: Uint8Array;
  },
): Promise<void> {
  await omniston.orderRegisterSignedOrder({
    quoteId: opts.quoteId,
    ownerSrcAddress: { chain: { $case: opts.chain, value: opts.ownerEvmAddress } },
    signedOrder: {
      order: {
        $case: "evmV1",
        value: {
          encodedOrder: opts.encodedOrder,
          signature: opts.signature,
          orderExtension: opts.orderExtension,
        },
      },
    },
    serializedOrderDetails: opts.serializedOrderDetails,
  });
}

/** Stream the order's lifecycle (executions + phases) by quote id. */
export function trackOrder(
  omniston: Omniston,
  quoteId: string,
  ownerEvmAddress: string,
  chain: Exclude<ChainKey, "ton">,
) {
  return omniston.orderTrack({
    quoteId,
    traderAddress: { chain: { $case: chain, value: ownerEvmAddress } },
  });
}

/** Disclose the HTLC secret so the output position can be claimed. */
export async function discloseSecret(
  omniston: Omniston,
  quoteId: string,
  executionIndex: number,
  secret: Uint8Array,
): Promise<void> {
  await omniston.orderDiscloseHtlcSecret({ quoteId, executionIndex, secret });
}
