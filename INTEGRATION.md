# Integration guide — Omniston Pay (gift checkout)

This package lets a buyer **pay in USDT (on TON, or cross-chain from Polygon /
Ethereum / BNB / Base) and have the gift delivered in TON** to a smart contract,
via a custodial proxy backend. It has two parts:

| Part | What it is | Where it runs |
|------|-----------|---------------|
| **`omniston-pay` SDK** (`src/`, built `dist/`) | Wallet-agnostic TS SDK: turns "pay USDT → deliver TON" into a few function calls. Builds the wallet payloads; **never touches wallets**. | The browser (your frontend) |
| **Proxy backend** | Optional custodial relayer: receives the swapped funds, converts USD₮→TON, sends TON + the gift payload to the contract. | Your backend, configured with `VITE_BACKEND_URL` |

A complete, working reference UI is in [`example/`](./example) —
`example/checkout.ts` + `checkout.html`. The public GitHub Pages demo is
client-only unless you build it with `VITE_BACKEND_URL`.

---

## How the gift-checkout flow works

The buyer never types the destination or payload — those are **configured by your
service**. The buyer only picks an input token, connects a wallet, and pays.

```
1. Your service configures the order: gift id + the TON contract messages
   (address + amount + payload) that actually buy the gift.
2. Frontend → POST /orders on the backend → gets an { id, deposit_address }.
3. Buyer picks an input token (USD₮ on TON, or cross-chain USDT) and connects
   their wallet (TonConnect for TON; injected/WalletConnect for EVM).
4. Frontend uses the SDK to build + send the swap so the funds land on the
   order's deposit_address:
     - TON source  → tonConnectUI.sendTransaction(swap.tonConnect)
     - EVM source  → sign swap.evm.typedData, then pay.settleEvmSwap(...)
5. Frontend subscribes to GET /orders/:id/events (SSE) for live status.
6. The backend (custodial): funded → converts USD₮→TON → sends TON + payload to
   the gift contract → purchased.  (Change handling / refunds are backend policy.)
```

The frontend's whole job is steps 2–5. The backend owns the proxy wallet, the
conversion, and the gift purchase.

---

## SDK — the four calls

Full API in [`README.md`](./README.md). The essentials:

```ts
import { OmnistonPay } from "omniston-pay";
const pay = new OmnistonPay();

pay.listInputTokens();        // tokens the buyer can pay WITH (incl. cross-chain)
pay.getQuote({ from, to, amount });          // who-gets-how-much (price preview)
const swap = await pay.createSwap({          // build the wallet payload
  from, to, amount,
  senderAddress,             // buyer's connected wallet (TON or 0x EVM)
  recipientAddress,          // the order's deposit_address (from POST /orders)
});
```

`createSwap` returns one of two shapes:

- **`swap.kind === "ton"`** — `await tonConnectUI.sendTransaction(swap.tonConnect)`.
  Sign + send = the swap settles to `recipientAddress`. Done.
- **`swap.kind === "evm"`** (cross-chain) — sign `swap.evm.typedData`
  (`eth_signTypedData_v4`), then call **`pay.settleEvmSwap(swap, signature, { onUpdate })`**.
  The SDK registers the gasless 1inch order, tracks the HTLC, and discloses the
  secret so USD₮ lands on `recipientAddress`. (You must first **approve** the
  input token to the order protocol — see `example/wallets/evm.ts` `ensureAllowance`.)

`example/checkout.ts` wires all of this end-to-end — copy its `realPay()` method
as your template.

---

## Backend API (what the frontend calls)

Base URL: set with `VITE_BACKEND_URL`.
Typed client: [`example/backend.ts`](./example/backend.ts).

### `POST /orders` — create an order
```jsonc
{
  "gift": { "provider": "portals", "gift_id": "...", "receiver": 123456 },
  "input_token": "pusd-polygon",          // informational
  "deposit_asset": "usdt-ton",            // "ton" | "usdt-ton" (what the proxy receives)
  "watch_units": "329752",                // USD₮ deposits: expected amount (minAmountOut)
  "refund_address": "EQ...buyer_ton",     // for cross-chain (sender is a resolver)
  "messages": [                            // the gift purchase, sent by the proxy
    { "address": "EQ...gift_contract", "amount": "100000000",
      "payload": "hello gift", "payload_kind": "text" }   // or a base64 BoC with "boc"
  ]
}
```
→ `201 { id, status, deposit_address, deposit_asset, required_ton_nano, ... }`

### `GET /orders/:id` — poll one order
→ the order object (same shape as above, with `status`, `purchase_tx`, `error`, …).

### `GET /orders/:id/events` — **SSE** live status (preferred over polling)
Emits the order JSON on each status change until terminal. Statuses:
`created → funded → converting → converted → purchasing → purchased`
(or `failed` / `expired`).

### `GET /config` — backend mode
→ `{ ton_mode: "mock"|"real", revalidate, gas_buffer_nano, usdt_ton_master, ton_network }`.
The example auto-detects `mock` (simulates a deposit so you can test the whole
flow with no real money) vs `real`.

---

## Run the reference UI locally

```bash
npm i
npm run dev          # http://localhost:5173  (index = swap widget, /checkout.html = gift checkout)
```

`.env` (copy from `.env.example`):

| var | purpose | default |
|-----|---------|---------|
| `VITE_BACKEND_URL` | proxy backend base URL | empty (client-only demo) |
| `VITE_WC_PROJECT_ID` | WalletConnect projectId for the EVM "Scan QR" flow (free at cloud.reown.com) | empty (QR disabled) |
| `VITE_TONCONNECT_MANIFEST` | public HTTPS TonConnect manifest URL (a phone can't reach `localhost`) | same-site demo manifest |

Build for production: `npm run build && npm run build:example` (output in `example/dist/`).

---

## Notes & gotchas

- **Wallets are yours.** The SDK builds payloads; you own TonConnect and the EVM
  connector (`example/wallets/`). Drop the SDK into your existing checkout.
- **Cross-chain liquidity is route-specific.** Reliable today: USDT/pUSD →
  USD₮(TON) from **Polygon (pUSD), BNB, Ethereum**. The proxy then swaps
  USD₮→TON. Target `to: "usdt-ton"` for cross-chain input (the example does this).
- **TonConnect manifest must be public HTTPS** — a phone can't fetch
  `http://localhost`. The Pages demo serves one from the same site; use your own
  deployed manifest in production.
- **Secrets stay server-side.** Service API keys and proxy wallet seeds live only
  in the backend. Never ship them to the client.
- **`payload_kind`**: `"text"` → the backend builds a TON comment cell; `"boc"`
  (default) → a raw base64 message body, validated up front.
