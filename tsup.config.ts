import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm", "cjs"],
  dts: true,
  clean: true,
  sourcemap: true,
  // Node 18+ and evergreen browsers have fetch/AbortController natively: no polyfills.
  target: "es2020",
});
