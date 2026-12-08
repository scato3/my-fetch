// Packs the library with `npm pack`, installs the tarball into a throwaway consumer
// project and uses it by package name: ESM import, CJS require, and a TypeScript
// type check of both (moduleResolution node16). Catches broken exports maps, missing
// files and bundles that crash on load, which tests on src/ cannot see.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(join(root, "dist/index.js"))) {
  console.error("dist/ is missing: run the build first");
  process.exit(1);
}

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: ["ignore", "pipe", "inherit"] }).toString();
const dir = mkdtempSync(join(tmpdir(), "hsc-fetch-consumer-"));

try {
  // Don't parse `npm pack --json`: its shape differs between npm versions (an array
  // in npm 10, an object in npm 11). Just find the tarball it wrote.
  run("npm", ["pack", "--pack-destination", dir], root);
  const filename = readdirSync(dir).find((name) => name.endsWith(".tgz"));
  if (!filename) throw new Error("npm pack did not produce a tarball");
  const files = {
    "package.json": JSON.stringify({ name: "consumer", private: true, type: "module" }),
    "esm.mjs": `
      import Api, { Api as Named, HttpError, TimeoutError } from "hsc-fetch";
      import assert from "node:assert/strict";
      assert.equal(Api, Named);
      globalThis.fetch = async (url, init) =>
        new Response(JSON.stringify({ url, auth: init.headers.authorization ?? null }), {
          headers: { "content-type": "application/json" },
        });
      const api = new Api({ baseUrl: "https://example.test", getToken: () => "t" });
      const res = await api.get({ url: "/ping" });
      assert.deepEqual(res.data, { url: "https://example.test/ping", auth: "Bearer t" });
      assert.ok(new HttpError("x", 500, "", null, new Response(), { headers: {} }) instanceof Error);
      assert.equal(typeof TimeoutError, "function");
      console.log("esm: ok");
    `,
    "cjs.cjs": `
      const assert = require("node:assert/strict");
      const lib = require("hsc-fetch");
      assert.equal(typeof lib.Api, "function");
      assert.equal(lib.default, lib.Api);
      assert.equal(typeof lib.HttpError, "function");
      console.log("cjs: ok");
    `,
    "types.mts": `
      import Api, { HttpError, type ApiResponse, type FetchOptions } from "hsc-fetch";
      const api = new Api({ baseUrl: "https://example.test", tokenOrigins: ["https://auth.example.test"] });
      const options: Omit<FetchOptions<{ id: number }>, "method"> = { url: "/users/1", retryCount: 1 };
      async function main() {
        const res: ApiResponse<{ id: number }> = await api.get<{ id: number }>(options);
        const id: number = res.data.id;
        try { await api.post<void, { name: string }>({ url: "/x", body: { name: "a" } }); }
        catch (e) { if (e instanceof HttpError) { const s: number = e.status; void s; } }
        return id;
      }
      void main;
    `,
    "types.cts": `
      import { Api, HttpError } from "hsc-fetch";
      const api = new Api({ timeout: 1000 });
      void api.request<string>({ url: "/x", method: "GET", responseType: "text" });
      void HttpError;
    `,
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        module: "node16",
        moduleResolution: "node16",
        target: "es2020",
        lib: ["es2020", "dom"],
        strict: true,
        noEmit: true,
        skipLibCheck: false,
        types: [],
      },
      include: ["types.mts", "types.cts"],
    }),
  };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);

  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", "--no-package-lock", join(dir, filename)], dir);
  process.stdout.write(run("node", ["esm.mjs"], dir));
  process.stdout.write(run("node", ["cjs.cjs"], dir));
  run("node", [join(root, "node_modules/typescript/bin/tsc"), "-p", "tsconfig.json"], dir);
  console.log("types: ok");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
