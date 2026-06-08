/**
 * Minimal EVM wallet connector built on the injected EIP-1193 provider
 * (`window.ethereum` — MetaMask, Rabby, Trust, Coinbase extension, …).
 *
 * Scope: connect, read address + chain, switch/add network, sign EIP-712 typed
 * data, and surface account/chain changes. No external dependency. For a
 * multi-wallet + mobile-QR experience, this is the seam where Reown AppKit /
 * WalletConnect would slot in behind the same interface.
 */

export interface EvmAccount {
  address: string;
  chainId: number;
}

interface Eip1193Provider {
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: string, handler: (...args: unknown[]) => void): void;
  removeListener?(event: string, handler: (...args: unknown[]) => void): void;
  isMetaMask?: boolean;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider & { providers?: Eip1193Provider[] };
  }
}

/** Network metadata used when asking the wallet to switch/add a chain. */
const EVM_NETWORKS: Record<
  number,
  { name: string; rpc: string[]; symbol: string; decimals: number; explorer: string }
> = {
  // publicnode endpoints — reliable browser CORS for the read-only eth_call/receipt polls.
  1: { name: "Ethereum", rpc: ["https://ethereum-rpc.publicnode.com"], symbol: "ETH", decimals: 18, explorer: "https://etherscan.io" },
  56: { name: "BNB Chain", rpc: ["https://bsc-rpc.publicnode.com"], symbol: "BNB", decimals: 18, explorer: "https://bscscan.com" },
  137: { name: "Polygon", rpc: ["https://polygon-bor-rpc.publicnode.com"], symbol: "POL", decimals: 18, explorer: "https://polygonscan.com" },
  8453: { name: "Base", rpc: ["https://base-rpc.publicnode.com"], symbol: "ETH", decimals: 18, explorer: "https://basescan.org" },
};

type Listener = (account: EvmAccount | null) => void;
type ProviderMode = "injected" | "walletconnect";

function toHexChain(id: number): string {
  return "0x" + id.toString(16);
}

/** WalletConnect projectId for the QR (mobile) flow. Set per environment with
 *  `VITE_WC_PROJECT_ID`; no public build should ship a project id by default. */
const WC_PROJECT_ID =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_WC_PROJECT_ID?.trim()) || "";

const WC_RPC_MAP: Record<number, string> = {
  1: "https://ethereum-rpc.publicnode.com",
  56: "https://bsc-rpc.publicnode.com",
  137: "https://polygon-bor-rpc.publicnode.com",
  8453: "https://base-rpc.publicnode.com",
};

export class EvmConnector {
  private provider: Eip1193Provider | null = null;
  private account: EvmAccount | null = null;
  private listeners = new Set<Listener>();
  private bound = false;
  private mode: ProviderMode | null = null;

  /** Resolve the injected provider, preferring MetaMask when several inject. */
  getProvider(): Eip1193Provider | null {
    if (this.provider) return this.provider;
    const injected = window.ethereum;
    if (!injected) return null;
    const pick =
      injected.providers?.find((p) => p.isMetaMask) ?? injected.providers?.[0] ?? injected;
    this.provider = pick;
    return pick;
  }

  hasProvider(): boolean {
    return !!window.ethereum;
  }

  /** Whether the QR (WalletConnect) flow is configured. */
  hasWalletConnect(): boolean {
    return !!WC_PROJECT_ID;
  }

  get current(): EvmAccount | null {
    return this.account;
  }

  /** Connect a browser-extension wallet (injected EIP-1193). */
  async connect(): Promise<EvmAccount> {
    const provider = this.getProvider();
    if (!provider) throw new Error("No EVM wallet detected. Install MetaMask (or use WalletConnect).");

    const accounts = (await provider.request({ method: "eth_requestAccounts" })) as string[];
    const address = accounts?.[0];
    if (!address) throw new Error("Wallet returned no account");

    const chainHex = (await provider.request({ method: "eth_chainId" })) as string;
    this.mode = "injected";
    this.bound = false;
    this.account = { address, chainId: parseInt(chainHex, 16) };
    this.attachEvents(provider);
    this.emit();
    return this.account;
  }

  /**
   * Connect via WalletConnect — opens a QR modal so a mobile wallet (Tonkeeper
   * has no EVM; here: MetaMask, Trust, Rabby mobile, etc.) can scan and pair.
   * `preferredChain` is requested as the active chain after pairing.
   */
  async connectWalletConnect(preferredChain: number): Promise<EvmAccount> {
    if (!WC_PROJECT_ID) {
      throw new Error("WalletConnect not configured — set VITE_WC_PROJECT_ID in .env");
    }
    const { EthereumProvider } = await import("@walletconnect/ethereum-provider");
    const wc = await EthereumProvider.init({
      projectId: WC_PROJECT_ID,
      chains: [preferredChain],
      optionalChains: [1, 56, 137, 8453],
      rpcMap: WC_RPC_MAP,
      showQrModal: true,
      metadata: {
        name: "Omniston Pay",
        description: "Pay in USDT, deliver TON to any address",
        url: window.location.origin,
        icons: ["https://ston.fi/favicon.ico"],
      },
    });

    await wc.connect(); // shows the QR modal and resolves once paired
    const address = wc.accounts?.[0];
    if (!address) throw new Error("WalletConnect returned no account");

    this.provider = wc as unknown as Eip1193Provider;
    this.mode = "walletconnect";
    this.bound = false;
    this.account = { address, chainId: wc.chainId };
    this.attachEvents(this.provider);
    this.emit();
    return this.account;
  }

  /** Ask the wallet to switch to `chainId`, adding the network if unknown. */
  async switchChain(chainId: number): Promise<void> {
    const provider = this.getProvider();
    if (!provider) throw new Error("No EVM wallet detected");
    try {
      await provider.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: toHexChain(chainId) }],
      });
    } catch (err) {
      const code = (err as { code?: number })?.code;
      const net = EVM_NETWORKS[chainId];
      if (code === 4902 && net) {
        await provider.request({
          method: "wallet_addEthereumChain",
          params: [
            {
              chainId: toHexChain(chainId),
              chainName: net.name,
              rpcUrls: net.rpc,
              nativeCurrency: { name: net.symbol, symbol: net.symbol, decimals: net.decimals },
              blockExplorerUrls: [net.explorer],
            },
          ],
        });
      } else {
        throw err;
      }
    }
    if (this.account) this.account = { ...this.account, chainId };
    this.emit();
  }

  /** Sign EIP-712 typed data (e.g. an Omniston order intent). */
  async signTypedData(typedDataJson: string): Promise<string> {
    const provider = this.getProvider();
    if (!provider || !this.account) throw new Error("EVM wallet not connected");
    return (await provider.request({
      method: "eth_signTypedData_v4",
      params: [this.account.address, typedDataJson],
    })) as string;
  }

  private pad32(addr: string): string {
    return addr.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  }

  /**
   * Read-only JSON-RPC call against the connected chain's PUBLIC RPC (not the
   * wallet provider). WalletConnect/QR providers proxy `eth_call` to a default
   * (often chain-1, CORS-blocked) endpoint, so reads must bypass them.
   */
  private async rpcCall<T>(method: string, params: unknown[]): Promise<T> {
    const chainId = this.account?.chainId;
    const url = chainId ? EVM_NETWORKS[chainId]?.rpc[0] : undefined;
    if (!url) throw new Error("No RPC endpoint for the connected chain");
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    const json = (await res.json()) as { result?: T; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || "RPC error");
    return json.result as T;
  }

  /** ERC-20 allowance(owner, spender). */
  async allowance(token: string, owner: string, spender: string): Promise<bigint> {
    const data = "0xdd62ed3e" + this.pad32(owner) + this.pad32(spender);
    const res = await this.rpcCall<string>("eth_call", [{ to: token, data }, "latest"]);
    // Some RPCs return "0x" (empty) for a zero/blank result — BigInt("0x") throws.
    return !res || res === "0x" ? 0n : BigInt(res);
  }

  /**
   * Ensure `spender` (the 1inch limit-order protocol) can pull `token`. If the
   * current allowance is below `min`, send an (unlimited) approve tx so the
   * resolver can fill the gasless order. Returns the approve tx hash, or null if
   * already approved.
   */
  async ensureAllowance(token: string, spender: string, min: bigint): Promise<string | null> {
    const provider = this.getProvider();
    if (!provider || !this.account) throw new Error("EVM wallet not connected");
    if ((await this.allowance(token, this.account.address, spender)) >= min) return null;
    const MAX = (1n << 256n) - 1n;
    const data = "0x095ea7b3" + this.pad32(spender) + MAX.toString(16).padStart(64, "0");
    return (await provider.request({
      method: "eth_sendTransaction",
      params: [{ from: this.account.address, to: token, data }],
    })) as string;
  }

  /** Poll until a tx is mined (or `timeoutMs` elapses). */
  async waitReceipt(txHash: string, timeoutMs = 120_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const receipt = await this.rpcCall<{ status?: string } | null>(
        "eth_getTransactionReceipt",
        [txHash],
      );
      if (receipt) {
        if (receipt.status && BigInt(receipt.status) === 0n) throw new Error("Approval tx reverted");
        return;
      }
      if (Date.now() > deadline) throw new Error("Approval tx not confirmed in time");
      await new Promise((r) => setTimeout(r, 2500));
    }
  }

  async disconnect(): Promise<void> {
    try {
      const wc = this.provider as (Eip1193Provider & { disconnect?: () => Promise<void> }) | null;
      if (this.mode === "walletconnect" && wc?.disconnect) await wc.disconnect();
    } catch {
      /* ignore */
    }
    this.account = null;
    this.mode = null;
    this.provider = null;
    this.bound = false;
    this.emit();
  }

  onChange(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private attachEvents(provider: Eip1193Provider): void {
    if (this.bound || !provider.on) return;
    this.bound = true;
    provider.on("accountsChanged", (...args: unknown[]) => {
      const accounts = args[0] as string[];
      if (!accounts?.length) this.account = null;
      else if (this.account) this.account = { ...this.account, address: accounts[0] };
      this.emit();
    });
    provider.on("chainChanged", (...args: unknown[]) => {
      const chainHex = args[0] as string;
      const id = typeof chainHex === "number" ? chainHex : parseInt(chainHex, 16);
      if (this.account) this.account = { ...this.account, chainId: id };
      this.emit();
    });
    // WalletConnect emits this when the mobile wallet ends the session.
    provider.on("disconnect", () => {
      this.account = null;
      this.mode = null;
      this.provider = null;
      this.bound = false;
      this.emit();
    });
  }

  private emit(): void {
    for (const l of this.listeners) l(this.account);
  }
}

let connector: EvmConnector | null = null;
export function getEvmConnector(): EvmConnector {
  if (!connector) connector = new EvmConnector();
  return connector;
}
