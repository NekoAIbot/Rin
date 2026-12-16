import assert from "node:assert/strict";
import { build } from "esbuild";

let handler;
let response = "success";
let tavilyKey = "synthetic-key";
let calls = [];
let preferenceReads = 0;
let savedSearch = true;
globalThis.fixtureSearchPreference = () => { preferenceReads++; return savedSearch; };
globalThis.Deno = { env: { get: name => ({
  SUPABASE_URL: "https://supabase.invalid", SUPABASE_ANON_KEY: "fixture",
  SUPABASE_SERVICE_ROLE_KEY: "fixture", TAVILY_API_KEY: tavilyKey,
})[name] } };
globalThis.serveChatFixture = h => { handler = h; };
globalThis.fetch = async (url, options) => {
  calls.push({ url, data: JSON.parse(options.body) });
  assert.equal(url, "https://api.tavily.com/search", "Current lookup must not call an LLM");
  assert.ok(options.signal);
  if (response === "failure") return new Response(null, { status: 503 });
  if (response === "empty") return Response.json({ results: [{ url: "javascript:bad", title: "unsafe", content: "skip" }] });
  return Response.json({ results: [
    { url: "https://official.example/phone", title: "Example launch", content: "Newest synthetic model." },
    { url: "https://official.example/phone", title: "Duplicate", content: "do not repeat" },
  ] });
};
const bundle = await build({
  entryPoints: ["supabase/functions/chat/index.ts"], bundle: true, write: false,
  format: "esm", platform: "node",
  plugins: [{ name: "offline", setup(build) {
    build.onResolve({ filter: /^https:\/\// }, args => ({ path: args.path, namespace: "fixtures" }));
    build.onLoad({ filter: /.*/, namespace: "fixtures" }, args => {
      if (args.path.startsWith("https://deno.land/")) {
        return { contents: "export const serve = globalThis.serveChatFixture;" };
      }
      if (args.path.startsWith("https://esm.sh/@supabase/")) {
        return { contents: `export const createClient = () => ({
          auth: { getClaims: async token => token === 'fixture'
            ? { data: { claims: { sub: 'synthetic-user' } } } : { error: 'invalid token' } },
          from: table => {
            if (table !== 'user_settings') throw new Error('Lookup should not read private memory');
            const query = {
              select: key => { if (key !== 'web_search_enabled') throw new Error('Excess preference read'); return query; },
              eq: (key,value) => { if (key !== 'user_id' || value !== 'synthetic-user') throw new Error('Not signed-in user'); return query; },
              abortSignal: () => query,
              maybeSingle: async () => ({ data: { web_search_enabled: globalThis.fixtureSearchPreference() } }),
            };
            return query;
          },
        })` };
      }
      throw new Error("Unexpected remote import");
    });
  } }],
});
await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const call = (content, token = "fixture", webSearchEnabled = true) => handler(new Request("https://test.invalid/chat", {
  method: "POST", headers: { Authorization: "Bearer " + token },
  body: JSON.stringify({ webSearchEnabled: webSearchEnabled === "legacy" ? undefined : webSearchEnabled, messages: [
    { role: "user", content: "Private earlier context" }, { role: "user", content },
  ] }),
}));
const { currentSearchQuery } = await import("../supabase/functions/_shared/current-search.ts");
const question = "How much is the latest iPhone in Nigeria? My private reference is XYZ.";
assert.equal(currentSearchQuery("Tell me a joke"), null);
assert.equal(currentSearchQuery(question).query, "latest iPhone official model and current price Nigeria");
assert.equal(currentSearchQuery("Search the web for transport news").query, "transport news");
assert.equal((await call(question, "wrong")).status, 401);
assert.match(await (await call(question, "fixture", false)).text(), /Turn on Web Search/);
assert.equal(calls.length, 0);
const output = await call(question);
assert.match(output.headers.get("Content-Type"), /text\/event-stream/);
const body = await output.text();
assert.match(body, /official\.example\/phone/);
assert.doesNotMatch(body, /Duplicate|Private earlier context/);
assert.equal(calls[0].data.query, "latest iPhone official model and current price Nigeria");
assert.equal(calls.length, 1);
for (const status of ["failure", "empty"]) {
  response = status;
  const body = await (await call(question)).text();
  assert.match(body, /couldn't verify/);
  assert.doesNotMatch(body, /Newest synthetic model/);
}
assert.equal(calls.length, 3);
tavilyKey = "";
assert.match(await (await call(question)).text(), /couldn't verify/);
assert.equal(calls.length, 3, "Absent search key must not fall through to a model guess");
assert.equal(preferenceReads, 0);
response = "success";
tavilyKey = "synthetic-key";
assert.match(await (await call(question, "fixture", "legacy")).text(), /official\.example/);
assert.equal(preferenceReads, 1);
savedSearch = false;
assert.match(await (await call(question, "fixture", "legacy")).text(), /Turn on Web Search/);
assert.equal(preferenceReads, 2);
assert.equal(calls.length, 4);
console.log("Web chat lookup passed: routing, minimal query, sources, no memory/model fallback, auth, empty results and provider failure.");
