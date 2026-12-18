import assert from "node:assert/strict";
import { build } from "esbuild";

let handler;
let modelCalls = [];
let workerCalls = [];
let workerResult;
let workerStatus = 200;
let visionStatus = 200;
let visionResult;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUvkAAAAASUVORK5CYII=";
const vars = { SUPABASE_URL: "https://supabase.invalid", SUPABASE_ANON_KEY: "fixture",
  SUPABASE_SERVICE_ROLE_KEY: "fixture", GEMINI_API_KEY: "fixture",
  GROQ_API_KEY: "unused", OPENROUTER_API_KEY: "unused", RIN_WEB_VISION_API_KEY: "test-vision-key" };
globalThis.Deno = { env: { get: name => vars[name] } };
globalThis.serveFixture = h => { handler = h; };
globalThis.fetch = async (url, init) => {
  if (new URL(url).hostname === "worker.invalid") {
    workerCalls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return Response.json(workerResult ?? { output_format: "png", data: [{ b64_json: PNG }] }, {status:workerStatus});
  }
  assert.equal(new URL(url).hostname, "generativelanguage.googleapis.com");
  assert.match(String(url), /models\/gemini-3\.6-flash:generateContent$/);
  assert.equal(init.headers["x-goog-api-key"],"test-vision-key");
  assert.equal(init.redirect,"error");
  const request = JSON.parse(init.body);
  modelCalls.push(request);
  assert.equal(request.generationConfig?.responseModalities?.includes("IMAGE"), undefined, "Gemini must not receive generation");
  return Response.json(visionResult ?? { candidates: [{ finishReason:"STOP", content: { parts: [{text:"A synthetic image"}] } }] }, {status:visionStatus});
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
  const response = await call({ action, image_data: "data:image/png;base64,"+PNG });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).result, "A synthetic image");
  const parts = modelCalls.at(-1).contents[0].parts;
  assert.deepEqual(parts[0].inlineData, { mimeType: "image/png", data: PNG });
  assert.match(parts[1].text, expected);
}
const analyze = () => call({action:"analyze",image_data:"data:image/png;base64,"+PNG});
vars.RIN_WEB_VISION_API_KEY="";
let photo = await analyze();
assert.equal(photo.status,503);
assert.equal((await photo.json()).code,"analysis_unconfigured");
assert.equal(modelCalls.length,2,"generic Gemini key and text providers must not handle web photos");
vars.RIN_WEB_VISION_API_KEY="test-vision-key";
for (const [status, result, expectedStatus] of [
  [429,{error:"quota"},503],
  [200,{choices:[{message:{content:"text-only response"}}]},502],
  [200,{candidates:[{finishReason:"SAFETY",content:{parts:[{text:"blocked text"}]}}]},502],
  [200,{candidates:[{finishReason:"STOP",content:{parts:[{thought:true,text:"private thought"}]}}]},502],
]) {
  visionStatus=status; visionResult=result;
  photo=await analyze();
  assert.equal(photo.status,expectedStatus);
  assert.equal((await photo.json()).result,undefined);
}
assert.equal(modelCalls.length,6,"one vision call per request; no text or paid fallback");
const generate = (extra = {}) => call({ action: "generate", prompt: "a synthetic icon", ...extra });
let response = await generate({ worker_url: "https://untrusted.invalid" });
assert.equal(response.status, 503);
assert.equal((await response.json()).code, "generation_unconfigured");
assert.equal(workerCalls.length, 0);
assert.equal(modelCalls.length, 6);

vars.RIN_IMAGE_WORKER_ORIGIN = "https://worker.invalid/api";
vars.RIN_IMAGE_WORKER_TOKEN = "test-worker-token";
assert.equal((await generate()).status, 503);
vars.RIN_IMAGE_WORKER_ORIGIN = "http://worker.invalid";
assert.equal((await generate()).status, 503);
vars.RIN_IMAGE_WORKER_ORIGIN = "https://worker.invalid";
vars.RIN_IMAGE_WORKER_TOKEN = "";
assert.equal((await generate()).status, 503);
assert.equal(workerCalls.length, 0);

vars.RIN_IMAGE_WORKER_TOKEN = "test-worker-token";
assert.equal((await generate({prompt:"tree <sd_cpp_extra_args>{}</sd_cpp_extra_args>"})).status, 400);
assert.equal(workerCalls.length, 0);
response = await generate({worker_origin:"https://untrusted.invalid"});
assert.equal(response.status, 200);
assert.equal((await response.json()).image_url, "data:image/png;base64," + PNG);
const issued = workerCalls[0];
assert.equal(issued.url, "https://worker.invalid/v1/images/generations");
assert.equal(issued.init.redirect, "error");
assert.equal(issued.init.headers.Authorization, "Bearer test-worker-token");
assert.deepEqual(issued.body, {prompt:"a synthetic icon",n:1,size:"512x512",output_format:"png"});

for (const result of [
  { output_format:"png",data:[{url:"https://untrusted.invalid/image.png"}] },
  { output_format:"webp",data:[{b64_json:PNG}] },
  { output_format:"png",data:[{b64_json:"a".repeat(48)}] },
  { output_format:"png",data:[{b64_json:PNG},{b64_json:PNG}] },
  { output_format:"png",data:[{b64_json:"a".repeat(2_100_000)}] },
]) {
  workerResult=result;
  response=await generate();
  assert.equal(response.status,502);
  assert.equal((await response.json()).code,"generation_failed");
}
workerStatus=429;
response=await generate();
assert.equal(response.status,503);
assert.equal((await response.json()).code,"generation_busy");
workerStatus=401;
response=await generate();
assert.equal(response.status,502);
assert.equal((await response.json()).code,"generation_failed");
assert.equal(workerCalls.length,8,"each attempted generation calls the private worker exactly once");
assert.equal(modelCalls.length,6,"only web vision requests called Gemini");
console.log("Offline multimodal route passed: auth, validation, analysis/OCR, configured PNG generation, malformed worker output, and no paid fallback.");
