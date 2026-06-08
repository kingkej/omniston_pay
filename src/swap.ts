/**
 * Swap building: turn a chosen route into a wallet-ready payload. TON-side swaps
 * yield TonConnect messages (sign + send = settled). EVM-source swaps yield an
 * EIP-712 order plus the context the integrator must keep to register/settle it.
 */
import { CHAINS, TON, isCrossChain, type PayAsset } from "./assets";
import { OmnistonPayError } from "./errors";
import { buildEvmOrder, buildTonSwap, requestQuote } from "./omniston";
import { computeQuote, normalizeLiveQuote, type QuoteDeps } from "./quote";
import { defaultValidUntil, hexToBase64 } from "./ton";
import { toBaseUnits } from "./format";
import type { Swap, TonConnectMessage } from "./types";

export interface BuildSwapOptions {
  inAsset: PayAsset;
  outAsset: PayAsset;
  amount: string;
  senderAddress: string;
  recipientAddress: string;
  slippagePercent: number;
}

export async function buildSwap(deps: QuoteDeps, opts: BuildSwapOptions): Promise<Swap> {
  const { inAsset, outAsset, amount, senderAddress, recipientAddress, slippagePercent } = opts;
  const amountHuman = Number(amount);
  const inputUnits = toBaseUnits(amount, inAsset.decimals).toString();

  // Cross-chain output (TON → EVM) is not wired yet.
  if (isCrossChain(outAsset)) {
    throw new OmnistonPayError(
      "UNSUPPORTED_ROUTE",
      "Cross-chain output settlement is not supported yet — the recipient must receive a TON-side asset.",
    );
  }

  // Same native-TON asset on both sides → a plain transfer.
  if (inAsset.id === outAsset.id && inAsset.id === TON.id) {
    const quote = await computeQuote(deps, {
      inAsset,
      outAsset,
      amount,
      slippagePercent,
      allowEstimate: true,
    });
    const message: TonConnectMessage = { address: recipientAddress, amount: inputUnits };
    return { kind: "ton", tonConnect: { validUntil: defaultValidUntil(), messages: [message] }, quote };
  }

  // One firm quote drives both the returned numbers and the build.
  const q = await requestQuote(deps.omniston, {
    inputAsset: inAsset,
    outputAsset: outAsset,
    inputUnits,
    slippagePercent,
    integratorAddress: deps.integratorAddress,
    integratorFeePips: deps.integratorFeePips,
    timeoutMs: deps.quoteTimeoutMs,
  });
  const quote = normalizeLiveQuote(q, inAsset, outAsset, amountHuman, deps.tonUsd, slippagePercent);

  // EVM source (cross-chain) → HTLC order intent for the EVM wallet to sign.
  if (isCrossChain(inAsset)) {
    const chainMeta = CHAINS[inAsset.chain];
    if (inAsset.chain === "ton" || chainMeta.evmChainId === undefined) {
      throw new OmnistonPayError("UNSUPPORTED_ROUTE", "Input is not an EVM asset.");
    }
    const hashingFunction =
      q.settlementData.$case === "order" ? q.settlementData.value.htlcHashingFunction : undefined;
    const { response, secret, secretHash } = await buildEvmOrder(
      deps.omniston,
      q.quoteId,
      senderAddress,
      inAsset.chain,
      recipientAddress,
      hashingFunction,
    );
    return {
      kind: "evm",
      evm: {
        quoteId: q.quoteId,
        chain: inAsset.chain,
        ownerSrcAddress: senderAddress,
        chainId: chainMeta.evmChainId,
        typedData: response.typedData,
        orderExtension: response.orderExtension,
        serializedOrderDetails: response.serializedOrderDetails,
        secret,
        secretHash,
      },
      quote,
    };
  }

  // TON-family swap (jetton↔TON, jetton↔jetton): settle through Omniston.
  const tx = await buildTonSwap(deps.omniston, q.quoteId, senderAddress, recipientAddress);
  const messages: TonConnectMessage[] = tx.messages.map((m) => ({
    address: m.targetAddress,
    amount: m.sendAmount,
    payload: m.payload ? hexToBase64(m.payload) : undefined,
    stateInit: m.jettonWalletStateInit ? hexToBase64(m.jettonWalletStateInit) : undefined,
  }));
  return { kind: "ton", tonConnect: { validUntil: defaultValidUntil(), messages }, quote };
}
