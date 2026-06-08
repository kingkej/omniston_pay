import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

// The example app lives in ./example and imports the SDK from ./src via the
// "omniston-pay" alias (the same specifier integrators use after `npm i`).
export default defineConfig({
  root: "example",
  base: "./",
  // .env lives at the repo root, but root="example" would make Vite look there —
  // point envDir at the repo root (where the npm script runs) so VITE_* load.
  envDir: process.cwd(),
  define: {
    global: "globalThis",
  },
  resolve: {
    alias: {
      "omniston-pay": fileURLToPath(new URL("./src/index.ts", import.meta.url)),
    },
  },
  server: {
    port: 5173,
    open: true,
  },
  build: {
    target: "es2021",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./example/index.html", import.meta.url)),
        checkout: fileURLToPath(new URL("./example/checkout.html", import.meta.url)),
        docs: fileURLToPath(new URL("./example/docs.html", import.meta.url)),
      },
    },
  },
});
