import { defineConfig } from "tsup";

// Bundles the SDK to a single ESM file + type declarations. Runtime deps
// (@ston-fi/omniston-sdk, @noble/hashes) are externalised so consumers install
// them transitively. Output is consumable from Node ESM and any bundler.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: true,
  sourcemap: true,
  clean: true,
  target: "es2021",
  treeshake: true,
});
