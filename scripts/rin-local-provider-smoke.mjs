/** Isolated provider smoke: no server, Supabase project, DB or user data. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";

const mode = process.argv[2] ?? "offline";
if (process.argv.length > 3 || !["offline", "one-search", "one-image-analysis"].includes(mode)) {
  console.error("Use: node scripts/rin-local-provider-smoke.mjs [offline|one-search|one-image-analysis]");
  process.exit(2);
}
if (mode === "offline") {
  for (const path of ["tests/chat-current-search-offline.mjs", "tests/multimodal-offline.mjs"]) {
    const result = spawnSync(process.execPath, [path], { stdio: "inherit" });
    if (result.status !== 0) process.exit(result.status ?? 1);
  }
  process.exit(0);
}

const search = mode === "one-search";
const needed = search ? "TAVILY_API_KEY" : "GEMINI_API_KEY";
const key = process.env[needed]?.trim();
if (!key) {
  console.error(`Not run: set a dedicated, quota-checked test ${needed} in the local environment. Do not paste it in chat or commit it.`);
  process.exit(2);
}
const allowed = search ? "api.tavily.com" : "generativelanguage.googleapis.com";
const originalFetch = globalThis.fetch;
let traversals = 0;
let status = null;
let handler;
globalThis.captureLocalSmokeHandler = callback => { handler = callback; };
globalThis.Deno = { env: { get: name => ({
  SUPABASE_URL: "https://isolated.invalid",
  SUPABASE_ANON_KEY: "local-smoke-only",
  SUPABASE_SERVICE_ROLE_KEY: undefined,
  [needed]: key,
})[name] } };
globalThis.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.hostname !== allowed || traversals >= 1) {
    throw new Error("Non-test, retry or fallback request blocked");
  }
  traversals++;
  const result = await originalFetch(input, { ...init, redirect: "error" });
  status = result.status;
  return result;
};

const file = `supabase/functions/${search ? "chat" : "multimodal"}/index.ts`;
try {
  // Suppress provider error text; emit only statuses and timing.
  console.error = () => {};
  const bundle = await build({
    entryPoints: [file], bundle: true, write: false, format: "esm", platform: "node", logLevel: "silent",
    plugins: [{ name: "local-smoke-transports", setup(builder) {
      builder.onResolve({ filter: /^https:\/\// }, args => ({ path: args.path, namespace: "isolated" }));
      builder.onLoad({ filter: /.*/, namespace: "isolated" }, args => {
        if (args.path.startsWith("https://deno.land/")) {
          return { contents: "export const serve = globalThis.captureLocalSmokeHandler;" };
        }
        if (args.path.startsWith("https://esm.sh/@supabase/")) {
          return { contents: `export const createClient = () => ({
            auth: { getClaims: async token => token === 'local-smoke-only'
              ? { data: { claims: { sub: 'local-operator' } } } : { error: 'invalid' } },
          })` };
        }
        throw new Error("Unexpected remote dependency");
      });
    } }],
  });
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
  assert.equal(typeof handler, "function");
  const body = search
    ? { messages: [{ role: "user", content: "How much is the latest iPhone in Nigeria?" }], webSearchEnabled: true }
    : { action: "analyze", image_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAeElEQVR4nO3PQQkAMAzAwEqc9EmqiD2OQSACLjPn/p0XNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWtCAFjSgBQ1oQQNa0IAWNKAFDWhBA1rQgBY0oAUNaEEDWvDWAqK0AQ/7aQu6AAAAAElFTkSuQmCC",
        prompt: "Name the dominant color in this tiny synthetic image." };
  const started = performance.now();
  const response = await handler(new Request("https://isolated.invalid/smoke", {
    method: "POST", headers: { Authorization: "Bearer local-smoke-only", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  const text = await response.text();
  const valid = search ? /data: .*https?:/.test(text) : Boolean(JSON.parse(text)?.result?.trim());
  const ok = response.ok && status === 200 && traversals === 1 && valid;
  console.log(JSON.stringify({ mode, ok, calls: traversals, provider_status: status,
    handler_status: response.status, duration_ms: Math.round(performance.now() - started),
    note: "Local real provider transport; simulated Supabase auth; no production access." }));
  if (!ok) process.exitCode = 1;
} catch {
  console.log(JSON.stringify({ mode, ok: false, calls: traversals, provider_status: status }));
  process.exitCode = 1;
}
