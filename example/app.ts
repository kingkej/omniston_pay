/**
 * Example integration of the `omniston-pay` SDK.
 *
 * The SDK is wallet-agnostic — this app owns wallet connection (TonConnect for
 * TON, an injected/WalletConnect EVM connector) and just feeds addresses in and
 * sends/signs the payloads the SDK returns.
 */
import type { TonConnectUI } from "@tonconnect/ui";
import { OmnistonPay, OmnistonPayError, type Quote, type Token } from "omniston-pay";

import { CHAIN_META } from "./chains";
import { DEMO_TON_ADDRESS } from "./config";
import { formatNumber, formatUsd, shortenAddress } from "./format";
import { getEvmConnector, type EvmAccount } from "./wallets/evm";
import { ProxyBackend } from "./backend";

const ICONS = {
  chevron: `<svg viewBox="0 0 24 24" fill="none"><path d="m6 9 6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  arrow: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 5v14m0 0 5-5m-5 5-5-5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  wallet: `<svg viewBox="0 0 24 24" fill="none"><path d="M3 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1m0 0H6a3 3 0 0 0-3 3v6a3 3 0 0 0 3 3h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2Zm-3 5h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none"><path d="m5 13 4 4L19 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  shield: `<svg viewBox="0 0 24 24" fill="none"><path d="M12 3 5 6v5c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-3Z" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  qr: `<svg viewBox="0 0 24 24" fill="none"><path d="M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 3h3m3 0v3m-3-6h3v3m-6 0h.01M17 20h.01M20 14h.01" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const BRAND_MARK = `<svg viewBox="0 0 40 40" fill="none"><defs><linearGradient id="bm" x1="0" y1="0" x2="40" y2="40"><stop stop-color="#28d8ff"/><stop offset="1" stop-color="#6b5bff"/></linearGradient></defs><rect width="40" height="40" rx="12" fill="url(#bm)"/><path d="M13 27V13l7 9 7-9v14" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const DEFAULT_RECIPIENT = DEMO_TON_ADDRESS;

interface Deps {
  pay: OmnistonPay;
  tc: TonConnectUI;
}

export class SwapApp {
  private root: HTMLElement;
  private pay: OmnistonPay;
  private tc: TonConnectUI;
  private evm = getEvmConnector();

  private inputs: Token[];
  private outputs: Token[];
  private from: Token;
  private to: Token;
  private amount = "25";
  private recipient = DEFAULT_RECIPIENT;
  private quote: Quote | null = null;

  private tonWallet: string | null = null;
  private evmWallet: EvmAccount | null = null;
  private menuSide: "in" | "out" = "in";
  private quoteSeq = 0;
  private quoteTimer?: number;
  private detailsOpen = false;
  private paying = false;
  private backend = ProxyBackend.fromEnv();
  private viaBackend = false;

  constructor(root: HTMLElement, deps: Deps) {
    this.root = root;
    this.pay = deps.pay;
    this.tc = deps.tc;
    this.inputs = this.pay.listInputTokens();
    this.outputs = this.pay.listOutputTokens();
    this.from = this.inputs.find((t) => t.id === "usdt-ton") ?? this.inputs[0];
    this.to = this.outputs.find((t) => t.id === "ton-native") ?? this.outputs[0];
  }

  mount(): void {
    this.root.innerHTML = this.template();
    this.bind();
    this.tc.onStatusChange((w) => {
      this.tonWallet = w?.account.address ?? null;
      this.renderWallet();
      this.renderPayButton();
    });
    this.evm.onChange((acc) => {
      this.evmWallet = acc;
      this.renderWallet();
      this.renderPayButton();
    });
    this.renderToken("in");
    this.renderToken("out");
    this.renderAddress();
    this.refreshQuote();
  }

  // ------------------------------------------------------------------ template
  private template(): string {
    return `
      <header class="topbar">
        <div class="brand">
          <span class="brand__mark">${BRAND_MARK}</span>
          <span class="brand__text"><strong>Omniston<span>Pay</span></strong><em>pay in USDT · receive on TON</em></span>
        </div>
        <button id="connectBtn" class="btn btn--ghost wallet-pill"><span class="ic">${ICONS.wallet}</span><span id="walletLabel">Connect wallet</span></button>
      </header>

      <section class="card">
        <div class="card__head">
          <h1>Swap & pay</h1>
          <span id="sourceBadge" class="badge badge--live"><i></i><span>Live quote</span></span>
        </div>

        <div class="field">
          <div class="field__top"><label>You pay</label><span id="payUsd" class="muted">—</span></div>
          <div class="field__row">
            <input id="amountInput" class="amount-input" inputmode="decimal" value="${this.amount}" placeholder="0" />
            ${this.assetButton("in")}
          </div>
          <div class="chips" id="chips">
            ${[10, 25, 50, 100].map((v) => `<button class="chip" data-amt="${v}">${v}</button>`).join("")}
            <button class="chip chip--max" data-amt="250">250</button>
          </div>
        </div>

        <div class="swap-divider"><span class="swap-divider__line"></span><span class="swap-divider__icon">${ICONS.arrow}</span><span class="swap-divider__line"></span></div>

        <div class="field field--receive">
          <div class="field__top"><label>Recipient receives</label><span id="rateInline" class="muted">—</span></div>
          <div class="field__row">
            <div class="receive-amount"><span id="receiveAmount" class="amount-input amount-input--ro">0</span></div>
            ${this.assetButton("out")}
          </div>
          <div class="field__top"><span id="receiveUsd" class="muted">—</span><span id="minReceive" class="muted">—</span></div>
        </div>

        <div class="field field--address">
          <div class="field__top"><label id="addrLabel">Send to</label><span id="addrState" class="muted">recipient TON address</span></div>
          <div class="address-row">
            <input id="addressInput" class="address-input" spellcheck="false" value="${this.recipient}" placeholder="EQ… / UQ… TON address" />
            <span id="addrCheck" class="addr-check">${ICONS.check}</span>
          </div>
        </div>

        <button id="detailsToggle" class="details-toggle"><span id="detailsSummary">Rate & fees</span><span class="ic ic--chev">${ICONS.chevron}</span></button>
        <div id="detailsPanel" class="details">
          ${this.detailRow("Rate", "detRate")}
          ${this.detailRow("Price impact", "detImpact")}
          ${this.detailRow("Min. received", "detMin")}
          ${this.detailRow("Protocol fee", "detFee")}
          ${this.detailRow("Network fee", "detGas")}
          ${this.detailRow("Max slippage", "detSlip")}
          ${this.detailRow("Route", "detRoute")}
        </div>

        ${this.backend ? `<label class="backend-toggle"><input type="checkbox" id="viaBackend" /><span>Route via proxy backend</span><small>relayer forwards TON to the recipient</small></label>` : ""}

        <button id="payBtn" class="btn btn--primary pay-btn" disabled><span class="pay-btn__shimmer"></span><span id="payLabel">Enter an amount</span></button>

        <p class="card__foot"><span class="ic">${ICONS.shield}</span> Routed by <a href="https://docs.ston.fi/developer-section/omniston" target="_blank" rel="noreferrer">Omniston · STON.fi</a>. Wallets are connected by this app; the SDK only returns payloads. <a href="./docs.html">Docs</a></p>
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

  private assetButton(side: "in" | "out"): string {
    const id = side === "in" ? "assetBtn" : "outAssetBtn";
    return `<button id="${id}" class="asset-btn">
      <span class="asset-btn__icon" data-icon="${side}"></span>
      <span class="asset-btn__meta"><strong data-sym="${side}">—</strong><small class="chain-tag" data-chain="${side}">—</small></span>
      <span class="ic ic--chev">${ICONS.chevron}</span>
    </button>`;
  }

  private detailRow(label: string, id: string): string {
    return `<div class="details__row"><span>${label}</span><span id="${id}" class="details__val">—</span></div>`;
  }

  // ---------------------------------------------------------------------- bind
  private q<T extends HTMLElement>(id: string): T {
    return this.root.querySelector<T>(`#${id}`)!;
  }

  private bind(): void {
    this.q("connectBtn").addEventListener("click", () => this.onConnectClick());

    const amountInput = this.q<HTMLInputElement>("amountInput");
    amountInput.addEventListener("input", () => {
      this.amount = amountInput.value.replace(/[^0-9.]/g, "");
      window.clearTimeout(this.quoteTimer);
      this.renderPayButton();
      this.quoteTimer = window.setTimeout(() => this.refreshQuote(), 350);
    });

    this.q("chips").addEventListener("click", (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLElement>(".chip");
      if (!chip) return;
      this.amount = chip.dataset.amt ?? this.amount;
      amountInput.value = this.amount;
      this.refreshQuote();
    });

    this.q("assetBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleMenu("in");
    });
    this.q("outAssetBtn").addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleMenu("out");
    });

    const addr = this.q<HTMLInputElement>("addressInput");
    addr.addEventListener("input", () => {
      this.recipient = addr.value.trim();
      this.renderAddress();
      this.renderPayButton();
    });

    this.q("detailsToggle").addEventListener("click", () => {
      this.detailsOpen = !this.detailsOpen;
      this.q("detailsPanel").classList.toggle("is-open", this.detailsOpen);
      this.q("detailsToggle").classList.toggle("is-open", this.detailsOpen);
    });

    this.q("payBtn").addEventListener("click", () => this.onPay());

    if (this.backend) {
      this.q<HTMLInputElement>("viaBackend").addEventListener("change", (e) => {
        this.viaBackend = (e.target as HTMLInputElement).checked;
        this.renderPayButton();
      });
    }

    this.q("assetMenu").addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => this.closeMenu());
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.closeMenu();
        this.closeEvmModal();
      }
    });

    this.q("evmInjected").addEventListener("click", () => this.runEvmConnect("injected"));
    this.q("evmQr").addEventListener("click", () => this.runEvmConnect("walletconnect"));
    this.q("evmModalClose").addEventListener("click", () => this.closeEvmModal());
    this.q("evmModalBackdrop").addEventListener("click", () => this.closeEvmModal());
  }

  // ------------------------------------------------------------------- helpers
  private isEvmIn(): boolean {
    return this.from.chainFamily === "evm";
  }
  private targetChainId(): number {
    return CHAIN_META[this.from.chain].evmChainId ?? 0;
  }
  private validRecipient(): boolean {
    const v = this.recipient;
    if (!v) return false;
    return /^(-1|0):[0-9a-fA-F]{64}$/.test(v) || (/^[A-Za-z0-9_-]{48}$/.test(v) && /^(EQ|UQ|kQ|0Q|Ef|Uf)/.test(v));
  }

  // ----------------------------------------------------------------- quoting
  private async refreshQuote(): Promise<void> {
    const n = Number(this.amount);
    if (!this.amount || !Number.isFinite(n) || n <= 0) {
      this.quote = null;
      this.renderEmpty();
      this.renderPayButton();
      return;
    }
    const seq = ++this.quoteSeq;
    this.setLoading(true);
    this.renderPayButton();
    try {
      const quote = await this.pay.getQuote({
        from: this.from.id,
        to: this.to.id,
        amount: this.amount,
        allowEstimate: true,
      });
      if (seq !== this.quoteSeq) return;
      this.quote = quote;
      this.renderQuote(quote);
    } catch (err) {
      if (seq !== this.quoteSeq) return;
      this.quote = null;
      this.renderEmpty();
      this.toast(this.errorMessage(err), "error");
    } finally {
      if (seq === this.quoteSeq) this.setLoading(false);
      this.renderPayButton();
    }
  }

  // -------------------------------------------------------------------- pay
  private async onPay(): Promise<void> {
    if (this.paying || !this.quote) return;

    if (this.viaBackend && this.backend) return this.payViaBackend(this.backend);

    if (this.isEvmIn()) return this.payEvm();

    if (!this.validRecipient()) return void this.toast("Enter a valid recipient TON address.", "error");
    if (!this.tonWallet) return void this.tc.openModal();

    this.paying = true;
    this.renderPayButton();
    try {
      const swap = await this.pay.createSwap({
        from: this.from.id,
        to: this.to.id,
        amount: this.amount,
        senderAddress: this.tonWallet,
        recipientAddress: this.recipient,
      });
      if (swap.kind !== "ton") throw new Error("Unexpected swap kind");
      await this.tc.sendTransaction(swap.tonConnect);
      this.toast(`Sent — ${swap.quote.amountOutReadable} ${this.to.symbol} on the way. 🎉`, "success");
    } catch (err) {
      this.toast(this.errorMessage(err), this.isCancel(err) ? "info" : "error");
    } finally {
      this.paying = false;
      this.renderPayButton();
    }
  }

  private async payEvm(): Promise<void> {
    const chainName = CHAIN_META[this.from.chain].name;
    if (!this.evmWallet) return this.openEvmModal();
    if (this.evmWallet.chainId !== this.targetChainId()) {
      try {
        await this.evm.switchChain(this.targetChainId());
      } catch {
        this.toast(`Couldn't switch the wallet to ${chainName}.`, "error");
      }
      return;
    }
    if (!this.validRecipient()) return void this.toast("Enter a valid recipient TON address.", "error");

    this.paying = true;
    this.renderPayButton();
    try {
      const swap = await this.pay.createSwap({
        from: this.from.id,
        to: this.to.id,
        amount: this.amount,
        senderAddress: this.evmWallet.address,
        recipientAddress: this.recipient,
      });
      if (swap.kind !== "evm") throw new Error("Unexpected swap kind");
      const sig = await this.evm.signTypedData(swap.evm.typedData);
      this.toast(`Order signed (${shortenAddress(sig, 6, 4)}). Settlement is the integrator/backend step.`, "success");
    } catch (err) {
      this.toast(this.errorMessage(err), this.isCancel(err) ? "info" : "error");
    } finally {
      this.paying = false;
      this.renderPayButton();
    }
  }

  /**
   * Route through the proxy backend: create an order, swap to its deposit
   * address, then poll until the relayer forwards TON to the recipient. The
   * "purchase" is a nominal send + surplus refund, both to the recipient, so
   * (without a gift contract) effectively all the swapped TON arrives there.
   */
  private async payViaBackend(backend: ProxyBackend): Promise<void> {
    if (!this.quote) return;
    const depositAsset =
      this.to.id === "ton-native" ? "ton" : this.to.id === "usdt-ton" ? "usdt-ton" : null;
    if (!depositAsset) {
      return void this.toast("Backend mode needs the output to be TON or USD₮ (TON).", "error");
    }
    if (!this.validRecipient()) {
      return void this.toast("Enter a valid recipient TON address.", "error");
    }

    let sender: string;
    if (this.isEvmIn()) {
      if (!this.evmWallet) return this.openEvmModal();
      if (this.evmWallet.chainId !== this.targetChainId()) {
        try {
          await this.evm.switchChain(this.targetChainId());
        } catch {
          /* ignore */
        }
        return;
      }
      sender = this.evmWallet.address;
    } else {
      if (!this.tonWallet) return void this.tc.openModal();
      sender = this.tonWallet;
    }

    this.paying = true;
    this.renderPayButton();
    try {
      const order = await backend.createOrder({
        gift: { provider: "test", gift_id: "demo", receiver: 0 },
        input_token: this.from.id,
        deposit_asset: depositAsset,
        watch_units: depositAsset === "usdt-ton" ? this.quote.minAmountOut : undefined,
        refund_address: this.recipient, // surplus also goes to the recipient
        messages: [{ address: this.recipient, amount: "50000000" }], // nominal 0.05 TON "purchase"
      });
      this.toast(`Order ${order.id.slice(0, 8)} — swapping to the proxy deposit…`, "info");

      const swap = await this.pay.createSwap({
        from: this.from.id,
        to: this.to.id,
        amount: this.amount,
        senderAddress: sender,
        recipientAddress: order.deposit_address, // swap lands on the proxy
      });
      if (swap.kind === "ton") await this.tc.sendTransaction(swap.tonConnect);
      else await this.evm.signTypedData(swap.evm.typedData);

      this.toast("Paid — waiting for the proxy to forward TON…", "info");
      const final = await backend.waitForOrder(order.id);
      if (final.status === "purchased") {
        this.toast("Proxy forwarded TON to the recipient. 🎉", "success");
      } else {
        this.toast(`Order ${final.status}${final.error ? ": " + final.error : ""}`,
          final.status === "refunded" ? "info" : "error");
      }
    } catch (err) {
      this.toast(this.errorMessage(err), this.isCancel(err) ? "info" : "error");
    } finally {
      this.paying = false;
      this.renderPayButton();
    }
  }

  // --------------------------------------------------------------- wallets UI
  private onConnectClick(): void {
    if (this.isEvmIn()) {
      if (this.evmWallet) this.evm.disconnect();
      else this.openEvmModal();
    } else {
      if (this.tonWallet) this.tc.disconnect();
      else this.tc.openModal();
    }
  }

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
      if (this.evmWallet && this.evmWallet.chainId !== this.targetChainId()) {
        await this.evm.switchChain(this.targetChainId());
      }
    } catch (err) {
      this.toast(this.errorMessage(err), this.isCancel(err) ? "info" : "error");
    }
  }

  // ----------------------------------------------------------------- menu
  private toggleMenu(side: "in" | "out"): void {
    const menu = this.q("assetMenu");
    if (!menu.hidden && this.menuSide === side) return this.closeMenu();
    this.menuSide = side;
    const list = side === "in" ? this.inputs : this.outputs;
    const current = side === "in" ? this.from : this.to;
    const onTon = list.filter((t) => !t.crossChain);
    const cross = list.filter((t) => t.crossChain);
    const opt = (t: Token) => {
      const m = CHAIN_META[t.chain];
      const active = t.id === current.id ? " is-active" : "";
      return `<button class="asset-opt${active}" data-id="${t.id}"><span class="asset-opt__icon">${t.icon}</span><span class="asset-opt__meta"><strong>${t.symbol}</strong><small>${t.name}</small></span><span class="chain-tag" style="--c:${m.color}">${m.badge}</span></button>`;
    };
    menu.innerHTML =
      `<div class="asset-group">On TON</div>` +
      onTon.map(opt).join("") +
      (cross.length ? `<div class="asset-group">Cross-chain → TON</div>` + cross.map(opt).join("") : "");

    const anchor = this.q(side === "in" ? "assetBtn" : "outAssetBtn");
    const r = anchor.getBoundingClientRect();
    menu.style.top = `${r.bottom + window.scrollY + 8}px`;
    menu.style.left = `${r.left + window.scrollX}px`;
    menu.style.width = `${Math.max(r.width, 280)}px`;
    menu.hidden = false;

    menu.querySelectorAll<HTMLElement>(".asset-opt").forEach((el) =>
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        const picked = list.find((t) => t.id === el.dataset.id);
        this.closeMenu();
        if (picked) this.selectToken(side, picked);
      }),
    );
  }

  private closeMenu(): void {
    const m = this.root.querySelector<HTMLElement>("#assetMenu");
    if (m) m.hidden = true;
  }

  private selectToken(side: "in" | "out", token: Token): void {
    if (side === "in") {
      this.from = token;
      // Cross-chain liquidity fills stablecoin→stablecoin (USDT → USD₮ on TON),
      // not USDT → native TON. Retarget the recipient asset for a live quote.
      if (token.crossChain && this.to.id === "ton-native") {
        const usdtTon = this.outputs.find((t) => t.id === "usdt-ton");
        if (usdtTon) {
          this.to = usdtTon;
          this.renderToken("out");
        }
      }
      this.renderToken("in");
    } else {
      this.to = token;
      this.renderToken("out");
    }
    this.renderAddress();
    this.renderWallet();
    this.refreshQuote();
  }

  // --------------------------------------------------------------- renders
  private renderToken(side: "in" | "out"): void {
    const t = side === "in" ? this.from : this.to;
    const m = CHAIN_META[t.chain];
    this.root.querySelector<HTMLElement>(`[data-icon="${side}"]`)!.innerHTML = t.icon;
    this.root.querySelector<HTMLElement>(`[data-sym="${side}"]`)!.textContent = t.symbol;
    const tag = this.root.querySelector<HTMLElement>(`[data-chain="${side}"]`)!;
    tag.textContent = m.badge;
    tag.style.setProperty("--c", m.color);
  }

  private renderAddress(): void {
    this.q("addrLabel").textContent = `Send ${this.to.symbol} to`;
    const ok = this.validRecipient();
    this.q("addrCheck").classList.toggle("is-ok", ok);
    const state = this.q("addrState");
    state.textContent = !this.recipient ? "recipient TON address" : ok ? shortenAddress(this.recipient, 6, 6) : "invalid address";
    state.classList.toggle("is-bad", !!this.recipient && !ok);
  }

  private setLoading(on: boolean): void {
    this.q("receiveAmount").parentElement?.classList.toggle("is-loading", on);
  }

  private renderEmpty(): void {
    this.q("receiveAmount").textContent = "0";
    ["receiveUsd", "minReceive", "payUsd", "rateInline", "detRate", "detImpact", "detMin", "detFee", "detGas", "detSlip", "detRoute"].forEach(
      (id) => (this.q(id).textContent = "—"),
    );
  }

  private renderQuote(quote: Quote): void {
    this.animate(this.q("receiveAmount"), Number(quote.amountOutReadable));
    this.q("receiveUsd").textContent = `≈ ${formatUsd(quote.amountInUsd)}`;
    this.q("minReceive").textContent = `min ${formatNumber(quote.minAmountOutReadable)} ${this.to.symbol}`;
    this.q("payUsd").textContent = `≈ ${formatUsd(quote.amountInUsd)}`;

    const rate = `1 ${this.from.symbol} ≈ ${quote.rate.toFixed(4)} ${this.to.symbol}`;
    this.q("rateInline").textContent = rate;
    this.q("detRate").textContent = rate;
    this.q("detImpact").textContent = `${quote.priceImpactPercent.toFixed(2)}%`;
    this.q("detMin").textContent = `${formatNumber(quote.minAmountOutReadable)} ${this.to.symbol}`;
    this.q("detFee").textContent = `${formatNumber(quote.feeOutReadable)} ${this.to.symbol}`;
    this.q("detGas").textContent = quote.networkFeeTon ? `${formatNumber(Number(quote.networkFeeTon) / 1e9)} TON` : "—";
    this.q("detSlip").textContent = `${quote.slippagePercent.toFixed(2)}%`;
    this.q("detRoute").textContent = quote.resolver ?? (quote.source === "estimate" ? "Live estimate" : "Omniston");

    const badge = this.q("sourceBadge");
    const live = quote.source === "live";
    badge.classList.toggle("badge--live", live);
    badge.classList.toggle("badge--est", !live);
    badge.querySelector("span")!.textContent = live ? "Live quote" : "Live estimate";
  }

  private renderWallet(): void {
    const label = this.q("walletLabel");
    const btn = this.q("connectBtn");
    const connected = this.isEvmIn() ? this.evmWallet : this.tonWallet;
    if (connected) {
      const addr = this.isEvmIn() ? this.evmWallet!.address : this.tonWallet!;
      label.textContent = shortenAddress(addr, this.isEvmIn() ? 6 : 4, 4);
      btn.classList.add("is-connected");
    } else {
      label.textContent = this.isEvmIn() ? "Connect EVM wallet" : "Connect wallet";
      btn.classList.remove("is-connected");
    }
  }

  private renderPayButton(): void {
    const btn = this.q<HTMLButtonElement>("payBtn");
    const label = this.q("payLabel");
    const n = Number(this.amount);
    let text = "Pay";
    let disabled = false;

    if (this.paying) {
      text = "Confirm in wallet…";
      disabled = true;
    } else if (!this.amount || !Number.isFinite(n) || n <= 0) {
      text = "Enter an amount";
      disabled = true;
    } else if (!this.quote) {
      text = "Fetching quote…";
      disabled = true;
    } else if (this.isEvmIn()) {
      const chainName = CHAIN_META[this.from.chain].name;
      if (!this.evmWallet) text = `Connect ${chainName} wallet`;
      else if (this.evmWallet.chainId !== this.targetChainId()) text = `Switch to ${chainName}`;
      else if (!this.validRecipient()) text = "Enter recipient address";
      else text = `Pay ${this.from.symbol} from ${chainName}`;
    } else if (!this.validRecipient()) {
      text = "Enter recipient address";
      disabled = true;
    } else if (!this.tonWallet) {
      text = "Connect wallet to pay";
    } else {
      text = `Pay & send ${formatNumber(this.quote.amountOutReadable)} ${this.to.symbol}`;
    }
    label.textContent = text;
    btn.disabled = disabled;
    btn.classList.toggle("is-cross", this.isEvmIn() && !disabled);
  }

  // -------------------------------------------------------------- utilities
  private isCancel(err: unknown): boolean {
    const m = err instanceof Error ? err.message : String(err);
    return /reject|denied|4001|cancel|closed/i.test(m);
  }

  private errorMessage(err: unknown): string {
    if (OmnistonPayError.is(err)) {
      switch (err.code) {
        case "NO_LIQUIDITY":
          return "No resolver can fill this route right now. Try another chain/token or amount.";
        case "QUOTE_TIMEOUT":
          return "Quote timed out — the resolver network is slow. Try again.";
        case "INVALID_ADDRESS":
        case "UNSUPPORTED_ROUTE":
          return err.message;
        case "INVALID_AMOUNT":
          return "Enter a valid amount.";
        case "NETWORK":
          return "Network error talking to Omniston. Check your connection.";
        default:
          return err.message;
      }
    }
    if (this.isCancel(err)) return "Cancelled.";
    return err instanceof Error ? err.message : String(err);
  }

  private animate(el: HTMLElement, target: number): void {
    if (!Number.isFinite(target)) {
      el.textContent = "0";
      return;
    }
    const decimals = target >= 1000 ? 2 : target >= 1 ? 4 : 6;
    const fmt = (v: number) => v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: decimals });
    const start = Number(el.textContent?.replace(/[^0-9.]/g, "")) || 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - t0) / 420));
      const eased = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(start + (target - start) * eased);
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = fmt(target);
    };
    requestAnimationFrame(step);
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
    }, 4200);
  }
}
