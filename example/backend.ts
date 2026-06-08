/**
 * Tiny client for the proxy-wallet backend (the Sanic relayer). Lets the example
 * run the full custodial flow: create an order, swap to its deposit address, and
 * poll until the backend has forwarded the TON.
 *
 * Configure with VITE_BACKEND_URL. The backend holds the proxy-wallet creds — the
 * frontend only needs its URL.
 */
export interface BackendOrder {
  id: string;
  status: string;
  deposit_address: string;
  deposit_asset: string;
  required_ton_nano: string;
  watch_units: string;
  received_units: string;
  ton_nano: string;
  funding_tx: string | null;
  conversion_tx: string | null;
  purchase_tx: string | null;
  refund_tx: string | null;
  refund_amount: string | null;
  error: string | null;
}

export interface BackendConfig {
  ton_mode: "mock" | "real";
  revalidate: boolean;
  gas_buffer_nano: string;
  usdt_ton_master: string;
  ton_network: string;
}

export interface CreateOrderInput {
  gift: { provider: string; gift_id: string; receiver: number };
  input_token: string;
  deposit_asset: "ton" | "usdt-ton";
  watch_units?: string;
  refund_address?: string;
  messages: { address: string; amount: string; payload?: string; payload_kind?: "text" | "boc" }[];
}

export class ProxyBackend {
  constructor(private base: string) {
    this.base = base.replace(/\/$/, "");
  }

  /** Build a proxy backend client only when an explicit URL is configured. */
  static fromEnv(): ProxyBackend | null {
    const env = import.meta.env.VITE_BACKEND_URL?.trim();
    if (env) return new ProxyBackend(env);
    return null;
  }

  async getConfig(): Promise<BackendConfig> {
    const res = await fetch(this.base + "/config");
    if (!res.ok) throw new Error(`Backend /config ${res.status}`);
    return (await res.json()) as BackendConfig;
  }

  async createOrder(input: CreateOrderInput): Promise<BackendOrder> {
    return this.req("POST", "/orders", input);
  }

  async getOrder(id: string): Promise<BackendOrder> {
    return this.req("GET", `/orders/${id}`);
  }

  /** DEV (mock backend only): pretend funds landed on the deposit address. */
  async simulateDeposit(id: string, amount: string, sender = "EQdemo_buyer"): Promise<unknown> {
    const res = await fetch(this.base + `/orders/${id}/_simulate-deposit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ amount, sender }),
    });
    if (!res.ok) throw new Error(`simulate-deposit ${res.status}`);
    return res.json();
  }

  /** Subscribe to order status via SSE (push). Resolves on a terminal status.
   *  EventSource auto-reconnects on transient drops. */
  streamOrder(
    id: string,
    onUpdate?: (o: BackendOrder) => void,
    { timeoutMs = 200_000 } = {},
  ): Promise<BackendOrder> {
    const terminal = new Set(["purchased", "refunded", "failed", "expired"]);
    return new Promise((resolve, reject) => {
      let last: BackendOrder | null = null;
      const es = new EventSource(`${this.base}/orders/${id}/events`);
      const timer = setTimeout(() => {
        es.close();
        last ? resolve(last) : reject(new Error("Order stream timed out"));
      }, timeoutMs);
      es.onmessage = (e) => {
        try {
          const o = JSON.parse(e.data) as BackendOrder;
          last = o;
          onUpdate?.(o);
          if (terminal.has(o.status)) {
            clearTimeout(timer);
            es.close();
            resolve(o);
          }
        } catch {
          /* ignore keep-alives / parse hiccups */
        }
      };
    });
  }

  /** Poll until the order reaches a terminal status (or times out). */
  async waitForOrder(
    id: string,
    onUpdate?: (o: BackendOrder) => void,
    { intervalMs = 2500, timeoutMs = 120_000 } = {},
  ): Promise<BackendOrder> {
    const terminal = new Set(["purchased", "refunded", "failed", "expired"]);
    const deadline = Date.now() + timeoutMs;
    let last: BackendOrder | null = null;
    while (Date.now() < deadline) {
      last = await this.getOrder(id);
      onUpdate?.(last);
      if (terminal.has(last.status)) return last;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    if (last) return last;
    throw new Error("Order polling timed out");
  }

  private async req(method: string, path: string, body?: unknown): Promise<BackendOrder> {
    const res = await fetch(this.base + path, {
      method,
      headers: body ? { "content-type": "application/json" } : {},
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = data?.error?.message || `Backend ${res.status}`;
      throw new Error(msg);
    }
    return data as BackendOrder;
  }
}
