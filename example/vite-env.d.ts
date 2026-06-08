/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** WalletConnect projectId (https://cloud.reown.com) — enables the EVM QR flow. */
  readonly VITE_WC_PROJECT_ID?: string;
  /** Public HTTPS URL of the TonConnect manifest. Overrides the bundled one. */
  readonly VITE_TONCONNECT_MANIFEST?: string;
  /** Proxy-wallet backend base URL. When set, the example can route swaps
   *  through the backend relayer instead of sending straight to the recipient. */
  readonly VITE_BACKEND_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
