export const DEMO_TON_ADDRESS =
  "0:0000000000000000000000000000000000000000000000000000000000000000";

export function getTonConnectManifestUrl(): string {
  const configured = import.meta.env.VITE_TONCONNECT_MANIFEST?.trim();
  if (configured) return configured;

  if (typeof window === "undefined") return "";
  return new URL("tonconnect-manifest.json", window.location.href).toString();
}
