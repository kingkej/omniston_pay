import "./styles.css";
import { TonConnectUI } from "@tonconnect/ui";
import { OmnistonPay } from "omniston-pay";
import { SwapApp } from "./app";
import { getTonConnectManifestUrl } from "./config";

// 1. The SDK — wallet-agnostic, no config required for defaults.
const pay = new OmnistonPay();

// 2. Wallet connection is the INTEGRATOR's job. Here: TonConnect for TON.
//    The public demo serves its manifest from the same GitHub Pages site.
const tc = new TonConnectUI({
  manifestUrl: getTonConnectManifestUrl(),
});

const root = document.getElementById("app");
if (!root) throw new Error("#app root not found");

new SwapApp(root, { pay, tc }).mount();
