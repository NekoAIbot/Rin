import assert from "node:assert/strict";
import { build } from "esbuild";

let handler;
let modelCalls = [];
const vars = { SUPABASE_URL: "https://supabase.invalid", SUPABASE_ANON_KEY: "fixture",
  SUPABASE_SERVICE_ROLE_KEY: "fixture", GEMINI_API_KEY: "fixture" };
globalThis.Deno = { env: { get: name => vars[name] } };
globalThis.serveFixture = h => { handler = h; };
globalThis.fetch = async (url, init) => {
  assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com");
  const request = JSON.parse(init.body);
  modelCalls.push(request);
  const generated = request.generationConfig?.responseModalities?.includes("IMAGE");
  const parts = generated ? [{ inlineData: { mimeType: "image/png", data: "AQID" } }]
    : [{ text: "A synthetic image" }];
  return Response.json({ candidates: [{ content: { parts } }] });
};
const result = await build({
  entryPoints: ["supabase/functions/multimodal/index.ts"], bundle: true,
  write: false, format: "esm", platform: "node",
  plugins: [{
    name: "offline-transports",
    setup(build) {
      build.onResolve({ filter: /^https:\/\// }, args => ({ path: args.path, namespace: "offline" }));
      build.onLoad({ filter: /.*/, namespace: "offline" }, args => {
        if (args.path.startsWith("https://deno.land/")) {
          return { contents: "export const serve = globalThis.serveFixture" };
        }
        if (args.path.startsWith("https://esm.sh/@supabase/")) {
          return { contents: `export const createClient = () => ({
            auth: { getClaims: async token => token === 'fixture'
              ? { data: { claims: { sub: 'synthetic-user' } } } : { error: 'invalid token' } },
          })` };
        }
        throw new Error("Unexpected import");
      });
    },
  }],
});
await import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].text).toString("base64"));
const call = (body, token = "fixture") => handler(new Request("https://test.invalid/multimodal", {
  method: "POST", headers: { "Authorization": "Bearer " + token },
  body: typeof body === "string" ? body : JSON.stringify(body),
}));

assert.equal((await call({ action: "generate", prompt: "demo" }, "bad")).status, 401);
assert.equal((await call("{")).status, 400);
for (const image_data of [undefined, {}, "data:image/png;base64,%%%%",
  "data:image/svg+xml;base64,AQID", "data:image/png;base64," + "AAAA".repeat(1747627)]) {
  assert.equal((await call({ action: "analyze", image_data })).status, 400);
}
assert.equal((await call({ action: "generate", prompt: {} })).status, 400);
assert.equal(modelCalls.length, 0, "invalid inputs should not reach the model");

for (const [action, expected] of [["analyze", /image analyst/], ["ocr", /OCR specialist/]]) {
  const response = await call({ action, image_data: "data:image/png;base64,AQID" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result, "A synthetic image");
  const parts = modelCalls.at(-1).contents[0].parts;
  assert.deepEqual(parts[0].inlineData, { mimeType: "image/png", data: "AQID" });
  assert.match(parts[1].text, expected);
}
const response = await call({ action: "generate", prompt: "a synthetic icon" });
assert.equal(response.status, 200);
assert.equal((await response.json()).image_url, "data:image/png;base64,AQID");
assert.equal(modelCalls.length, 3);
console.log("Offline multimodal route passed: auth, malformed and oversize uploads, analysis, OCR, generation.");
