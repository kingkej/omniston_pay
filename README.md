# omniston-pay

A small, **wallet-agnostic** TypeScript SDK that turns paying in USDT (on TON,
or cross-chain from an EVM chain) and delivering the result to a TON address into
four functions. Built on [STON.fi Omniston](https://docs.ston.fi/developer-section/omniston).

> The SDK **never touches wallets**. You pass addresses in and get quotes and
> signable payloads out. Connecting TonConnect / an EVM wallet and signing is the
> integrator's job — so you can drop this into an existing checkout (e.g. a
> Telegram-gift purchase flow that today only accepts TON) without adopting our
> wallet stack.

---

## Public demo

This repository is configured to publish the example app to GitHub Pages from
`.github/workflows/pages.yml`.

- `/` — swap-and-pay demo
- `/checkout.html` — checkout flow shell
- `/docs.html` — demo docs and environment setup

The public build is client-only by default. It does not embed a WalletConnect
project id or custodial proxy backend URL.

---

## Install

```bash
npm i omniston-pay
```

Runtime deps are only `@ston-fi/omniston-sdk` and `@noble/hashes`. Works in the
browser and in Node 18+.

## Quickstart (pay USD₮ on TON → deliver TON)

```ts
import { OmnistonPay } from "omniston-pay";

const pay = new OmnistonPay();

// 1. price it — "who gets how much"
const quote = await pay.getQuote({ from: "usdt-ton", to: "ton-native", amount: "25" });
console.log(quote.amountOutReadable, quote.to.symbol); // "14.83" "TON"

// 2. build the payload (you supply the connected wallet's address + recipient)
const swap = await pay.createSwap({
  from: "usdt-ton",
  to: "ton-native",
  amount: "25",
  senderAddress,        // the user's connected TON wallet
  recipientAddress,     // where the TON should land (your contract / the buyer)
});

// 3. sign + send with YOUR TonConnect instance — the swap settles to recipient
if (swap.kind === "ton") {
  await tonConnectUI.sendTransaction(swap.tonConnect);
}
```

That's the whole TON path: sign + send = the swap executes and the output lands
at `recipientAddress`.

---

## Core calls

| # | Goal | Call |
|---|------|------|
| 1 | Get all input tokens (incl. cross-chain) | `pay.listInputTokens()` |
| 2 | Get all output tokens | `pay.listOutputTokens()` |
| 3 | Initiate a swap (TON or cross-chain), choose the recipient | `pay.createSwap({ … })` |
| 4 | Get swap params — who gets how much | `pay.getQuote({ … })` |
| 5 | Settle a signed EVM-source swap | `pay.settleEvmSwap(swap, signature, { … })` |

---

## API reference

### `new OmnistonPay(config?)`

```ts
interface OmnistonPayConfig {
  omnistonApiUrl?: string;        // default "wss://omni-ws.ston.fi"
  integratorAddress?: string;     // your TON address, to collect integrator fees
  integratorFeePips?: number;     // fee in pips (1/1_000_000)
  defaultSlippagePercent?: number;// default 1
  quoteTimeoutMs?: number;        // default 12000
}
```

Holds one Omniston WebSocket connection. Call `pay.close()` when done.

### `listInputTokens(): Token[]` / `listOutputTokens(): Token[]`

Input = everything you can pay **with** (TON, TON jettons, and cross-chain EVM
USDT). Output = everything the recipient can **receive** (TON-side assets,
delivered to a TON address).

```ts
interface Token {
  id: string;            // "usdt-ton", "usdt-bnb", "ton-native", …
  symbol: string;
  name: string;
  decimals: number;
  chain: "ton" | "polygon" | "ethereum" | "bnb" | "base";
  chainFamily: "ton" | "evm";
  address?: string;      // jetton master / ERC-20; absent = native coin
  crossChain: boolean;   // true → paying with it is an EVM→TON swap
  icon: string;          // inline SVG
}
```

`getToken(id)` resolves one token, or `undefined`.

### `getQuote(params): Promise<Quote>`

```ts
interface GetQuoteParams {
  from: string;            // input token id
  to: string;              // output token id
  amount: string;          // human-readable, e.g. "25" or "25.5"
  slippagePercent?: number;
  allowEstimate?: boolean; // preview only — see below
}
```

Returns a firm **live** quote from the resolver network. If no resolver can fill
the route it throws `NO_LIQUIDITY` — unless `allowEstimate: true`, in which case
it returns a live-price **estimate** (`quote.source === "estimate"`). Use
estimates for input previews while the user types; never to settle a payment.

```ts
interface Quote {
  source: "live" | "estimate";
  from: Token; to: Token;
  amountIn: string;  amountInReadable: string;   // input (base units / human)
  amountOut: string; amountOutReadable: string;  // net output the recipient gets
  minAmountOut: string; minAmountOutReadable: string; // worst case after slippage
  rate: number;                 // output per 1 input
  priceImpactPercent: number;
  slippagePercent: number;
  feeOut: string; feeOutReadable: string;        // protocol+integrator fee, in output
  networkFeeTon?: string;       // source-chain gas budget, nanoTON
  amountInUsd: number; amountOutUsd: number;
  resolver?: string;            // live quotes only
  quoteId?: string;
  expiresAt: number;            // unix seconds — refresh after this
}
```

### `createSwap(params): Promise<Swap>`

```ts
interface CreateSwapParams {
  from: string; to: string; amount: string;
  senderAddress: string;     // sender on the INPUT chain (TON or EVM address)
  recipientAddress: string;  // TON address that receives the output
  slippagePercent?: number;
}
```

Returns a wallet-ready payload. **Two shapes:**

```ts
type Swap =
  | { kind: "ton"; tonConnect: { validUntil: number; messages: TonConnectMessage[] }; quote: Quote }
  | { kind: "evm"; evm: EvmSwapContext; quote: Quote };
```

- **`kind: "ton"`** (TON-source) → pass `swap.tonConnect` straight to
  `tonConnectUI.sendTransaction(...)`. Sign + send = the swap executes and the
  output is delivered to `recipientAddress`.
- **`kind: "evm"`** (cross-chain, EVM-source) → sign `swap.evm.typedData` with the
  user's EVM wallet (`eth_signTypedData_v4`), then call `settleEvmSwap(...)`.
  See **Cross-chain** below for the settlement that follows.

```ts
interface EvmSwapContext {
  quoteId: string;
  chain: "polygon" | "ethereum" | "bnb" | "base";
  chainId: number;            // EIP-155 — switch the wallet to this before signing
  typedData: string;          // EIP-712 JSON for eth_signTypedData_v4
  orderExtension: Uint8Array; // copy verbatim into the signed-order registration
  serializedOrderDetails?: Uint8Array;
  secret: Uint8Array;         // PERSIST — needed later to claim the output
  secretHash: Uint8Array;
}
```

### `getTonUsdPrice(): Promise<number>` · `close(): void`

Helper for USD display; cached ~1 min. `close()` shuts the WebSocket.

---

## Errors

Every rejection is an `OmnistonPayError` with a stable `.code`:

```ts
try {
  await pay.getQuote({ from, to, amount });
} catch (e) {
  if (OmnistonPayError.is(e)) {
    switch (e.code) { /* … */ }
  }
}
```

| code | when |
|------|------|
| `INVALID_AMOUNT` | amount empty / non-numeric / ≤ 0 |
| `UNKNOWN_TOKEN` | `from`/`to` id not in the catalogue |
| `INVALID_ADDRESS` | sender/recipient malformed for its chain |
| `UNSUPPORTED_ROUTE` | route not supported (e.g. cross-chain **output**) |
| `NO_LIQUIDITY` | no resolver can fill the route right now |
| `QUOTE_TIMEOUT` | resolver network didn't answer in time |
| `BUILD_FAILED` | Omniston rejected the tx/order build |
| `NETWORK` | WebSocket/transport failure |
| `UNKNOWN` | anything unexpected |

`e.cause` carries the original error when wrapping one.

---

## Cross-chain (EVM → TON)

Omniston settles cross-chain swaps as **HTLC atomic swaps**. Two realities to
design around:

1. **Liquidity is route-specific and intermittent.** Today the reliable route is
   **USDT → USD₮ (Tether on TON)** from **BNB and Ethereum**. `USDT → native TON`,
   `→ jUSDT`, and Polygon currently return `NO_LIQUIDITY`. So for a cross-chain
   input, target `to: "usdt-ton"` (the example does this automatically). If you
   need native TON at the end, do a second on-chain `USD₮ → TON` swap (fills
   reliably on TON).

2. **Signing ≠ settlement.** `createSwap` returns the EIP-712 order to sign. To
   actually settle, call `settleEvmSwap(swap, signature, { onUpdate })`. The SDK
   registers the signed order with Omniston, tracks the HTLC lifecycle, and
   discloses the generated secret when the output position is ready. Keep
   `evm.secret` available until settlement completes. A backend can own that
   context for relayer flows; a frontend demo can call `settleEvmSwap` directly
   while the page remains open.

Minimal EVM-source usage:

```ts
const swap = await pay.createSwap({ from: "usdt-bnb", to: "usdt-ton", amount: "25", senderAddress: evmAddr, recipientAddress: tonAddr });
if (swap.kind === "evm") {
  await wallet.switchChain(swap.evm.chainId);           // your EVM wallet
  const signature = await wallet.signTypedData(swap.evm.typedData);
  await pay.settleEvmSwap(swap, signature, {
    onUpdate: (status) => console.log(status),
  });
}
```

---

## Using it inside a gift-purchase flow

This SDK is the **funding layer**: "get the buyer the TON they need from USDt
(any chain)". The gift purchase itself is a separate transaction (e.g. your
service's TonConnect payload). Two integration shapes:

- **2-step (non-custodial):** swap USDt → TON to the **buyer's own** wallet
  (`recipientAddress = buyerWallet`), then send the gift-purchase transaction
  from that wallet. Two signatures, no backend.
- **Relayer (custodial):** swap to **your** service wallet
  (`recipientAddress = serviceWallet`), then your backend fires the gift purchase
  (with its payload) from that wallet. One signature for the buyer; needs a
  backend + refund handling.

Either way the SDK's job ends at "TON delivered to `recipientAddress`".

---

## Example app

A minimal, polished integration lives in [`example/`](./example) — it owns the
wallets (TonConnect + an injected/WalletConnect EVM connector) and drives the UI
entirely through the SDK.

```bash
npm i
npm run dev          # opens the example on http://localhost:5173
```

Optional `.env` (example only — see [`.env.example`](./.env.example)):

- `VITE_WC_PROJECT_ID` — WalletConnect projectId for the EVM "Scan QR" flow
  (free at https://cloud.reown.com).
- `VITE_TONCONNECT_MANIFEST` — public HTTPS URL of your TonConnect manifest (a
  phone can't reach `http://localhost`). The GitHub Pages build serves a safe
  default manifest from the same site.
- `VITE_BACKEND_URL` — optional proxy backend URL for custodial checkout flows.
  Leave empty for the public client-only demo.

---

## Project layout

```
src/            the SDK (published; deps: omniston-sdk, @noble/hashes only)
  index.ts        public exports
  client.ts       OmnistonPay class (validation + error mapping)
  quote.ts        getQuote logic (live + estimate)
  swap.ts         createSwap logic (TonConnect / EVM order payloads)
  omniston.ts     low-level Omniston wrapper
  tokens.ts       token catalogue
  errors.ts       OmnistonPayError + codes
  types.ts        public types
example/        a wallet-owning integration demo (TonConnect + EVM connector)
```

## Scripts

```bash
npm run build       # build the SDK to dist/ (tsc + .d.ts)
npm run typecheck   # type-check everything
npm run dev         # run the example
npm run build:example
```

## License

MIT
