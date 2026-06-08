/**
 * Gift-checkout emulation (second page).
 *
 * Shows the realistic shape of a gift purchase: the destination address + payload
 * are CONFIGURED BY THE SERVICE (shown separately, the buyer never types them).
 * The buyer only picks an input token, connects a wallet, and pays. The proxy
 * backend then delivers TON + payload to the gift contract — change returns to
 * the buyer.
 *
 * Works against a real backend (genuine on-chain delivery) or a mock backend
 * (the page simulates the deposit so the whole flow runs without funds).
 */
import "./styles.css";
import { TonConnectUI } from "@tonconnect/ui";
import { OmnistonPay, type Quote, type Token } from "omniston-pay";

import { ProxyBackend, type BackendConfig, type BackendOrder } from "./backend";
import { CHAIN_META } from "./chains";
import { DEMO_TON_ADDRESS, getTonConnectManifestUrl } from "./config";
import { formatNumber, formatUsd, shortenAddress } from "./format";
import { getEvmConnector, type EvmAccount } from "./wallets/evm";

const ICONS = {
  chevron: `<svg viewBox="0 0 24 24" fill="none"><path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  wallet: `<svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1m0 0H6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-3 5h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  gift: `<svg viewBox="0 0 24 24" fill="none"><path d="M20 12v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8M2 7h20v5H2V7Zm10 0v14M12 7S10.5 3 8 3a2 2 0 0 0 0 4m4 0s1.5-4 4-4a2 2 0 0 1 0 4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 5v14m0 0 5-5m-5 5-5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  qr: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 3h3m3 0v3m-3-6h3v3m-6 0h.01M17 20h.01M20 14h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const DEFAULT_GIFT_CONTRACT = DEMO_TON_ADDRESS;

function toNano(human: string, decimals = 9): string {
  const n = Number(human);
  if (!Number.isFinite(n) || n <= 0) return "0";
  return BigInt(Math.round(n * 10 ** decimals)).toString();
}

function isTonAddress(v: string): boolean {
  return /^(-1|0):[0-9a-fA-F]{64}$/.test(v) || (/^[A-Za-z0-9_-]{48}$/.test(v) && /^(EQ|UQ|kQ|0Q|Ef|Uf)/.test(v));
}

class CheckoutApp {
  private root: HTMLElement;
  private pay: OmnistonPay;
  private tc: TonConnectUI;
  private backend: ProxyBackend | null;
  private evm = getEvmConnector();

  private inputs: Token[];
  private from: Token;
  private giftAddress = DEFAULT_GIFT_CONTRACT;
  private payload = "";
  private payloadMode: "text" | "boc" = "text";
  private giftPriceTon = "1";
  private amount = "0";
  private quote: Quote | null = null;
  private cfg: BackendConfig | null = null;

  private tonWallet: string | null = null;
  private evmWallet: EvmAccount | null = null;
  private paying = false;
  private busyRecompute = false;

  constructor(root: HTMLElement, pay: OmnistonPay, tc: TonConnectUI) {
    this.root = root;
    this.pay = pay;
    this.tc = tc;
    this.backend = ProxyBackend.fromEnv();
    this.inputs = pay.listInputTokens();
    this.from = this.inputs.find((t) => t.id === "usdt-ton") ?? this.inputs[0];
  }

  async mount(): Promise<void> {
    this.root.innerHTML = this.template();
    this.bind();
    this.tc.onStatusChange((w) => {
      this.tonWallet = w?.account.address ?? null;
      this.renderWallet();
      this.renderPay();
    });
    this.evm.onChange((a) => {
      this.evmWallet = a;
      this.renderWallet();
      this.renderPay();
    });
    this.renderToken();
    if (this.backend) {
      try {
        this.cfg = await this.backend.getConfig();
      } catch {
        this.setStatus("⚠️ Backend unreachable at VITE_BACKEND_URL.", true);
      }
    }
    this.renderBackendBadge();
    await this.recompute();
  }

  // ------------------------------------------------------------------ template
  private template(): string {
    return `
      <header class="topbar">
        <div class="brand">
          <span class="brand__mark">${ICONS.gift}</span>
          <span class="brand__text"><strong>Gift<span>Checkout</span></strong><em>pay in USDT · contract gets TON + payload</em></span>
        </div>
        <button id="connectBtn" class="btn btn--ghost wallet-pill"><span class="ic">${ICONS.wallet}</span><span id="walletLabel">Connect wallet</span></button>
      </header>

      <section class="card co-config">
        <div class="card__head"><h1>Gift order</h1><span class="co-tag">set by the service · buyer never types this</span></div>
        <div class="co-field"><label>Gift contract (destination)</label><input id="giftAddr" class="address-input mono" spellcheck="false" value="${this.giftAddress}" /></div>
        <div class="co-row">
          <div class="co-field co-field--sm"><label>Price (TON)</label><input id="giftPrice" class="co-input" inputmode="decimal" value="${this.giftPriceTon}" /></div>
          <div class="co-field">
            <div class="co-field__head">
              <label>Payload (optional)</label>
              <div class="seg" id="payloadSeg">
                <button class="seg__btn is-active" data-mode="text">Text</button>
                <button class="seg__btn" data-mode="boc">BoC</button>
              </div>
            </div>
            <input id="giftPayload" class="address-input" spellcheck="false" placeholder="comment text (e.g. gift #123)" value="${this.payload}" />
          </div>
        </div>
        <p class="co-note">${ICONS.arrow} TON + payload land on the contract above, sent <b>by the proxy wallet</b> — not by the buyer.</p>
      </section>

      <section class="card">
        <div class="card__head"><h1>Buyer pays</h1><span id="backendBadge" class="badge badge--est"><i></i><span>backend</span></span></div>

        <div class="field">
          <div class="field__top"><label>Pay with</label><span id="payNote" class="muted">—</span></div>
          <div class="field__row">
            <div class="receive-amount"><span id="payAmount" class="amount-input amount-input--ro">0</span></div>
            <button id="assetBtn" class="asset-btn">
              <span id="assetIcon" class="asset-btn__icon"></span>
              <span class="asset-btn__meta"><strong id="assetSym">—</strong><small id="assetChain" class="chain-tag">—</small></span>
              <span class="ic ic--chev">${ICONS.chevron}</span>
            </button>
          </div>
          <div class="field__top"><span id="payUsd" class="muted">—</span><span id="contractGets" class="muted">—</span></div>
        </div>

        <button id="payBtn" class="btn btn--primary pay-btn" disabled><span class="pay-btn__shimmer"></span><span id="payLabel">Loading…</span></button>

        <div id="status" class="co-status" hidden></div>

        <p class="card__foot"><span class="ic">${ICONS.wallet}</span> Routed by Omniston · proxy backend required for live checkout. <a href="./docs.html">Docs</a></p>
      </section>

      <div id="assetMenu" class="asset-menu" hidden></div>

      <div id="evmModal" class="modal" hidden>
        <div class="modal__backdrop" id="evmModalBackdrop"></div>
        <div class="modal__card">
          <div class="modal__head"><strong>Connect EVM wallet</strong><button id="evmModalClose" class="modal__x">${ICONS.close}</button></div>
          <button id="evmInjected" class="connect-opt"><span class="connect-opt__ic">${ICONS.wallet}</span><span class="connect-opt__meta"><strong>Browser wallet</strong><small>MetaMask, Rabby, Trust…</small></span></button>
          <button id="evmQr" class="connect-opt"><span class="connect-opt__ic">${ICONS.qr}</span><span class="connect-opt__meta"><strong>Scan QR code</strong><small>WalletConnect · mobile wallets</small></span></button>
          <p id="evmModalNote" class="modal__note" hidden></p>
        </div>
      </div>

      <div id="toasts" class="toasts"></div>
    `;
  }

  // ---------------------------------------------------------------------- bind
  private q<T extends HTMLElement>(id: string): T {
    return this.root.querySelector<T>(`#${id}`)!;
  }

  private bind(): void {
    this.q("connectBtn").addEventListener("click", () => {
      if (this.isEvmIn()) this.evmWallet ? this.evm.disconnect() : this.openEvmModal();
      else this.tonWallet ? this.tc.disconnect() : this.tc.openModal();
    });
    this.q<HTMLInputElement>("giftAddr").addEventListener("input", (e) => {
      this.giftAddress = (e.target as HTMLInputElement).value.trim();
      this.renderPay();
    });
    this.q<HTMLInputElement>("giftPayload").addEventListener("input", (e) => {
      this.payload = (e.target as HTMLInputElement).value.trim();
    });
    this.q("payloadSeg").addEventListener("click", (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>(".seg__btn");
      if (!btn) return;
      this.payloadMode = (btn.dataset.mode as "text" | "boc") ?? "text";
      this.root.querySelectorAll("#payloadSeg .seg__btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      const input = this.q<HTMLInputElement>("giftPayload");
      input.placeholder =
        this.payloadMode === "text" ? "comment text (e.g. gift #123)" : "base64 BoC (te6cc…) — for smart contracts";
      input.classList.toggle("mono", this.payloadMode === "boc");
    });
    this.q<HTMLInputElement>("giftPrice").addEventListener("input", (e) => {
      this.giftPriceTon = (e.target as HTMLInputElement).value.replace(/[^0-9.]/g, "");
      this.debouncedRecompute();
    });
    this.q("assetBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleMenu();
    });
    this.q("payBtn").addEventListener("click", () => this.onPay());
    this.q("assetMenu").addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => this.closeMenu());

    this.q("evmInjected").addEventListener("click", () => this.runEvmConnect("injected"));
    this.q("evmQr").addEventListener("click", () => this.runEvmConnect("walletconnect"));
    this.q("evmModalClose").addEventListener("click", () => this.closeEvmModal());
    this.q("evmModalBackdrop").addEventListener("click", () => this.closeEvmModal());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.closeMenu();
        this.closeEvmModal();
      }
    });
  }

  private isEvmIn(): boolean {
    return this.from.chainFamily === "evm";
  }
  private outputTokenId(): string {
    // gift contract takes TON; cross-chain only reaches USD₮(TON) → backend converts
    return this.isEvmIn() ? "usdt-ton" : "ton-native";
  }
  private targetChainId(): number {
    return CHAIN_META[this.from.chain].evmChainId ?? 0;
  }

  // -------------------------------------------------------------- compute / UI
  private _t?: number;
  private debouncedRecompute(): void {
    window.clearTimeout(this._t);
    this._t = window.setTimeout(() => this.recompute(), 350);
  }

  private async recompute(): Promise<void> {
    const price = Number(this.giftPriceTon);
    if (!Number.isFinite(price) || price <= 0) {
      this.quote = null;
      this.renderPay();
      return;
    }
    this.busyRecompute = true;
    this.renderPay();
    try {
      const tonUsd = await this.pay.getTonUsdPrice();
      const gasTon = this.cfg ? Number(this.cfg.gas_buffer_nano) / 1e9 : 0.15;
      const requiredTon = price + gasTon;
      // size the USDT input from the TON we need, with headroom for fees/slippage
      const headroom = this.isEvmIn() ? 1.1 : 1.06;
      this.amount = (requiredTon * (tonUsd || 1) * headroom).toFixed(2);
      this.quote = await this.pay.getQuote({
        from: this.from.id,
        to: this.outputTokenId(),
        amount: this.amount,
        allowEstimate: true,
      });
    } catch {
      this.quote = null;
    } finally {
      this.busyRecompute = false;
      this.renderPay();
    }
  }

  private renderToken(): void {
    const m = CHAIN_META[this.from.chain];
    this.q("assetIcon").innerHTML = this.from.icon;
    this.q("assetSym").textContent = this.from.symbol;
    const tag = this.q("assetChain");
    tag.textContent = m.badge;
    tag.style.setProperty("--c", m.color);
    this.renderWallet();
  }

  private renderWallet(): void {
    const label = this.q("walletLabel");
    const conn = this.isEvmIn() ? this.evmWallet : this.tonWallet;
    if (conn) {
      label.textContent = shortenAddress(this.isEvmIn() ? this.evmWallet!.address : this.tonWallet!, 5, 4);
      this.q("connectBtn").classList.add("is-connected");
    } else {
      label.textContent = this.isEvmIn() ? "Connect EVM wallet" : "Connect wallet";
      this.q("connectBtn").classList.remove("is-connected");
    }
  }

  private renderBackendBadge(): void {
    const b = this.q("backendBadge");
    const span = b.querySelector("span")!;
    if (!this.backend) {
      span.textContent = "no backend";
      return;
    }
    if (!this.cfg) {
      span.textContent = "backend ?";
      return;
    }
    const mock = this.cfg.ton_mode === "mock";
    b.classList.toggle("badge--est", mock);
    b.classList.toggle("badge--live", !mock);
    span.textContent = mock ? "backend: mock (simulated)" : `backend: real · ${this.cfg.ton_network}`;
  }

  private renderPay(): void {
    if (this.quote) {
      this.animate(this.q("payAmount"), Number(this.amount));
      this.q("payUsd").textContent = `≈ ${formatUsd(this.quote.amountInUsd)}`;
      this.q("payNote").textContent = this.busyRecompute ? "updating…" : `for a ${this.giftPriceTon} TON gift`;
      this.q("contractGets").textContent = `contract gets ${this.giftPriceTon} TON + payload`;
    } else {
      this.q("payAmount").textContent = "0";
      this.q("payUsd").textContent = "—";
    }
    this.renderPayButton();
  }

  private renderPayButton(): void {
    const btn = this.q<HTMLButtonElement>("payBtn");
    const label = this.q("payLabel");
    let text = `Pay & deliver`;
    let disabled = false;
    if (!this.backend) {
      text = "Set VITE_BACKEND_URL";
      disabled = true;
    } else if (this.paying) {
      text = "Working…";
      disabled = true;
    } else if (!this.quote) {
      text = "Set a gift price";
      disabled = true;
    } else if (!isTonAddress(this.giftAddress)) {
      text = "Invalid gift contract address";
      disabled = true;
    } else if (this.cfg?.ton_mode === "real") {
      const conn = this.isEvmIn() ? this.evmWallet : this.tonWallet;
      if (!conn) text = `Connect ${this.isEvmIn() ? "EVM" : "TON"} wallet`;
      else text = `Pay ≈ ${formatNumber(this.amount)} ${this.from.symbol}`;
    } else {
      text = `Simulate purchase (mock)`;
    }
    label.textContent = text;
    btn.disabled = disabled;
    btn.classList.toggle("is-cross", this.isEvmIn() && !disabled);
  }

  // ----------------------------------------------------------------- menu
  private toggleMenu(): void {
    const menu = this.q("assetMenu");
    if (!menu.hidden) return this.closeMenu();
    const onTon = this.inputs.filter((t) => !t.crossChain);
    const cross = this.inputs.filter((t) => t.crossChain);
    const opt = (t: Token) => {
      const m = CHAIN_META[t.chain];
      const active = t.id === this.from.id ? " is-active" : "";
      return `<button class="asset-opt${active}" data-id="${t.id}"><span class="asset-opt__icon">${t.icon}</span><span class="asset-opt__meta"><strong>${t.symbol}</strong><small>${t.name}</small></span><span class="chain-tag" style="--c:${m.color}">${m.badge}</span></button>`;
    };
    menu.innerHTML =
      `<div class="asset-group">On TON</div>` + onTon.map(opt).join("") +
      `<div class="asset-group">Cross-chain → TON</div>` + cross.map(opt).join("");
    const r = this.q("assetBtn").getBoundingClientRect();
    menu.style.top = `${r.bottom + window.scrollY + 8}px`;
    menu.style.left = `${r.left + window.scrollX}px`;
    menu.style.width = `${Math.max(r.width, 280)}px`;
    menu.hidden = false;
    menu.querySelectorAll<HTMLElement>(".asset-opt").forEach((el) =>
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = this.inputs.find((x) => x.id === el.dataset.id);
        this.closeMenu();
        if (t) {
          this.from = t;
          this.renderToken();
          this.recompute();
        }
      }),
    );
  }
  private closeMenu(): void {
    const m = this.root.querySelector<HTMLElement>("#assetMenu");
    if (m) m.hidden = true;
  }

  // ------------------------------------------------------------------- connect
  private openEvmModal(): void {
    const modal = this.q("evmModal");
    const note = this.q("evmModalNote");
    const hasInjected = this.evm.hasProvider();
    const hasQr = this.evm.hasWalletConnect();
    this.q("evmInjected").classList.toggle("is-disabled", !hasInjected);
    this.q("evmQr").classList.toggle("is-disabled", !hasQr);
    const notes: string[] = [];
    if (!hasInjected) notes.push("No browser wallet detected.");
    if (!hasQr) notes.push("Set VITE_WC_PROJECT_ID to enable QR.");
    note.textContent = notes.join(" ");
    note.hidden = notes.length === 0;
    modal.hidden = false;
  }

  private closeEvmModal(): void {
    const m = this.root.querySelector<HTMLElement>("#evmModal");
    if (m) m.hidden = true;
  }

  private async runEvmConnect(method: "injected" | "walletconnect"): Promise<void> {
    this.closeEvmModal();
    try {
      if (method === "injected") await this.evm.connect();
      else {
        this.toast("Opening WalletConnect — scan the QR…", "info");
        await this.evm.connectWalletConnect(this.targetChainId());
      }
      if (this.evmWallet && this.evmWallet.chainId !== this.targetChainId())
        await this.evm.switchChain(this.targetChainId());
    } catch (e) {
      const m = String((e as Error)?.message || e);
      this.toast(m, /reject|denied|4001|cancel|closed/i.test(m) ? "info" : "error");
    }
  }

  // ---------------------------------------------------------------------- pay
  private async onPay(): Promise<void> {
    if (this.paying || !this.backend || !this.quote) return;
    if (!isTonAddress(this.giftAddress)) return void this.toast("Invalid gift contract address.", "error");

    const depositAsset = this.isEvmIn() ? "usdt-ton" : "ton";
    const priceNano = toNano(this.giftPriceTon);
    const refund = this.tonWallet || DEMO_TON_ADDRESS;

    this.paying = true;
    this.renderPayButton();
    this.clearStatus();
    try {
      this.setStatus("• Creating order on the proxy backend…");
      const order = await this.backend.createOrder({
        gift: { provider: "demo", gift_id: "gift-demo", receiver: 0 },
        input_token: this.from.id,
        deposit_asset: depositAsset,
        watch_units: depositAsset === "usdt-ton" ? this.quote.minAmountOut : undefined,
        refund_address: refund,
        messages: [
          { address: this.giftAddress, amount: priceNano, payload: this.payload || undefined, payload_kind: this.payloadMode },
        ],
      });
      this.setStatus(`• Order ${order.id.slice(0, 8)} · proxy deposit ${shortenAddress(order.deposit_address, 8, 8)}`);

      const proceed =
        this.cfg?.ton_mode === "real" ? await this.realPay(order) : await this.mockPay(order);
      if (!proceed) return; // cross-chain: signed only, nothing to wait for yet

      let final: BackendOrder;
      try {
        final = await this.backend.streamOrder(order.id, (o) => this.onOrderUpdate(o));
      } catch {
        // SSE unavailable → fall back to polling
        final = await this.backend.waitForOrder(order.id, (o) => this.onOrderUpdate(o));
      }
      this.renderResult(final);
    } catch (err) {
      this.setStatus(`✗ ${String((err as Error)?.message || err)}`, true);
      this.toast(String((err as Error)?.message || err), "error");
    } finally {
      this.paying = false;
      this.renderPayButton();
    }
  }

  /** Returns true if the caller should wait for the proxy to settle the deposit.
   *  Cross-chain (EVM) orders are gasless and only signed here — settlement
   *  (resolver registration) is the remaining step, so we return false. */
  private async realPay(order: BackendOrder): Promise<boolean> {
    const sender = this.isEvmIn() ? this.evmWallet?.address : this.tonWallet;
    if (!sender) {
      if (this.isEvmIn()) this.openEvmModal();
      else this.tc.openModal();
      throw new Error("Connect a wallet to pay");
    }

    if (this.isEvmIn()) {
      const chainName = CHAIN_META[this.from.chain].name;
      this.setStatus(`• Getting ${chainName} cross-chain quote & building the gasless order…`);
      const swap = await this.pay.createSwap({
        from: this.from.id,
        to: this.outputTokenId(), // USD₮(TON)
        amount: this.amount,
        senderAddress: sender,
        recipientAddress: order.deposit_address,
      });
      if (swap.kind !== "evm") throw new Error("Unexpected swap kind");

      // The resolver fills the order with `transferFrom`, so the limit-order
      // protocol must be allowed to pull the input token first. Approve once
      // (this is the only step that costs a little gas on the source chain).
      const td = JSON.parse(swap.evm.typedData) as {
        domain: { verifyingContract: string };
        message: { makerAsset: string; makingAmount: string };
      };
      this.setStatus(`• Checking ${this.from.symbol} approval for the order protocol…`);
      const approveTx = await this.evm.ensureAllowance(
        td.message.makerAsset,
        td.domain.verifyingContract,
        BigInt(td.message.makingAmount),
      );
      if (approveTx) {
        this.setStatus(`• Approving ${this.from.symbol} (${shortenAddress(approveTx, 6, 4)}) — waiting for confirmation…`);
        await this.evm.waitReceipt(approveTx);
        this.setStatus(`• ✓ ${this.from.symbol} approved.`);
      }

      this.setStatus("• Sign the gasless cross-chain order in your wallet (no gas, no on-chain tx)…");
      const sig = await this.evm.signTypedData(swap.evm.typedData);
      this.setStatus(`• ✓ Order signed (${shortenAddress(sig, 6, 4)}).`);
      this.setStatus("• Registering the order & waiting for the resolver to fill the HTLC…");
      await this.pay.settleEvmSwap(swap, sig, { onUpdate: (s) => this.onSettleUpdate(s) });
      this.setStatus("• ✓ Cross-chain settled — USD₮ delivered to the proxy. Converting to TON…");
      return true; // proceed: backend funds (USD₮ on proxy) → converts → contract
    }

    // TON source: a real swap that delivers to the proxy
    this.setStatus("• Swapping your USDT to the proxy deposit (sign in wallet)…");
    const swap = await this.pay.createSwap({
      from: this.from.id,
      to: this.outputTokenId(),
      amount: this.amount,
      senderAddress: sender,
      recipientAddress: order.deposit_address,
    });
    if (swap.kind === "ton") await this.tc.sendTransaction(swap.tonConnect);
    this.setStatus("• Paid — the proxy will pick it up and deliver…");
    return true;
  }

  private async mockPay(order: BackendOrder): Promise<boolean> {
    // No real swap — simulate the deposit landing so the backend proceeds.
    const sim = String(Math.floor(Number(order.watch_units) * 1.4));
    this.setStatus("• (mock) Simulating the swap deposit landing on the proxy…");
    await this.backend!.simulateDeposit(order.id, sim);
    return true;
  }

  private _seenSettle = new Set<string>();
  private onSettleUpdate(s: string): void {
    const map: Record<string, string> = {
      registering: "• Order registered with Omniston…",
      "disclosing-secret": "• Resolver locked the HTLC — disclosing the secret to claim USD₮…",
      TRADE_STATUS_IN_PROGRESS: "• Resolver filling the cross-chain swap…",
      TRADE_STATUS_PARTIALLY_FILLED: "• Cross-chain swap partially filled…",
    };
    const line = map[s];
    if (line && !this._seenSettle.has(s)) {
      this._seenSettle.add(s);
      this.setStatus(line);
    }
  }

  private _seen = new Set<string>();
  private onOrderUpdate(o: BackendOrder): void {
    const steps: Record<string, string> = {
      created: "• Waiting for your payment to reach the proxy…",
      funded: "• Payment received by the proxy ✓",
      converting: "• Converting USD₮ → TON on the proxy wallet…",
      converted: "• Converted to TON ✓",
      purchasing: "• Delivering TON + payload to the gift contract…",
    };
    const line = steps[o.status];
    if (line && !this._seen.has(o.status)) {
      this._seen.add(o.status);
      this.setStatus(line);
    }
  }

  private renderResult(o: BackendOrder): void {
    if (o.status === "purchased") {
      const change = o.refund_amount ? `${formatNumber(Number(o.refund_amount) / 1e9)} TON` : "0";
      const lines = [
        `✅ Delivered. The gift contract received ${this.giftPriceTon} TON + payload from the proxy wallet.`,
        o.funding_tx ? `   funded: ${o.funding_tx}` : "",
        o.conversion_tx ? `   converted: ${o.conversion_tx}` : "",
        `   purchase: ${o.purchase_tx}`,
        `   change to buyer: ${change}${o.refund_tx ? " (" + o.refund_tx + ")" : ""}`,
      ].filter(Boolean);
      this.setStatus(lines.join("\n"));
      this.toast("Gift delivered — TON + payload sent to the contract. 🎁", "success");
    } else {
      this.setStatus(`✗ Order ${o.status}${o.error ? ": " + o.error : ""}`, o.status !== "refunded");
      this.toast(`Order ${o.status}`, o.status === "refunded" ? "info" : "error");
    }
  }

  // -------------------------------------------------------------- status / fx
  private clearStatus(): void {
    const s = this.q("status");
    s.textContent = "";
    s.hidden = false;
    s.classList.remove("is-bad");
    this._seen.clear();
    this._seenSettle.clear();
  }
  private setStatus(line: string, bad = false): void {
    const s = this.q("status");
    s.hidden = false;
    s.classList.toggle("is-bad", bad);
    s.textContent = (s.textContent ? s.textContent + "\n" : "") + line;
  }

  private animate(el: HTMLElement, target: number): void {
    if (!Number.isFinite(target)) return void (el.textContent = "0");
    el.textContent = target.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  private toast(message: string, type: "success" | "error" | "info" = "info"): void {
    const host = this.q("toasts");
    const el = document.createElement("div");
    el.className = `toast toast--${type}`;
    el.textContent = message;
    host.appendChild(el);
    requestAnimationFrame(() => el.classList.add("is-in"));
    setTimeout(() => {
      el.classList.remove("is-in");
      setTimeout(() => el.remove(), 300);
    }, 4500);
  }
}

const pay = new OmnistonPay();
const tc = new TonConnectUI({ manifestUrl: getTonConnectManifestUrl() });

const root = document.getElementById("app");
if (!root) throw new Error("#app not found");
new CheckoutApp(root, pay, tc).mount();
