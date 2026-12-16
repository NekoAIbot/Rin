import assert from "node:assert/strict";
import { build } from "esbuild";

const messages = [{ id: 1, conversation_id: "web-thread", user_id: "owner",
  role: "user", content: "Context saved in the web app.", created_at: 1 }];
const link = { id: "link", user_id: "owner", platform: "telegram", external_id: "42",
  conversation_id: "web-thread", metadata: { voice_replies: false } };
const code = { id: "code", code: "LINK42", platform: "telegram", user_id: "owner",
  consumed_at: null, expires_at: "2099-01-01T00:00:00Z" };
const tables = {
  bot_channel_links: [link], bot_link_codes: [code], messages,
  conversations: [{ id: "web-thread", user_id: "owner" }],
  profiles: [{ user_id: "owner", display_name: "Fixture User" }],
  user_settings: [{ user_id: "owner", telegram_enabled: true }],
  telegram_updates: [], error_log: [], user_memory: [], conversation_summaries: [],
  emotional_patterns: [], identity_evolution: [], behavioral_insights: [],
};
let fail = null;
const outbound = [];
const contexts = [];
const prompts = [];
let handler;

function from(name) {
  assert.ok(tables[name], "unexpected database table: " + name);
  const filters = [];
  let operation = "read";
  let value;
  let single = false;
  let sorting = false;
  let max = Infinity;
  const q = {
    select: () => q,
    eq: (k, v) => { filters.push(r => r[k] === v); return q; },
    is: (k, v) => { filters.push(r => r[k] === v); return q; },
    gt: (k, v) => { filters.push(r => r[k] > v); return q; },
    order: () => { sorting = true; return q; },
    limit: (n) => { max = n; return q; },
    single: () => { single = true; return q; },
    maybeSingle: () => { single = true; return q; },
    update: (v) => { operation = "update"; value = v; return q; },
    insert: (v) => { operation = "insert"; value = v; return q; },
    upsert: (v) => { operation = "upsert"; value = v; return q; },
    then(resolve, reject) {
      return Promise.resolve().then(() => {
        const rows = tables[name];
        if (fail === name) return { data: null, error: { code: "08006", message: "Fixture DB unavailable" } };
        let data = rows.filter(r => filters.every(f => f(r)));
        if (operation === "insert" && name === "telegram_updates" && rows.some(r => r.update_id === value.update_id)) {
          return { data: null, error: { code: "23505" } };
        }
        if (operation === "insert") {
          data = [{ created_at: rows.length + 1, ...value }];
          rows.push(...data);
        } else if (operation === "upsert") {
          const original = rows.find(r => r.platform === value.platform && r.external_id === value.external_id);
          assert.ok(original, "test only allows reconfirming its existing link");
          data = [Object.assign(original, value)];
        } else if (operation === "update") {
          data.forEach(r => Object.assign(r, value));
        }
        if (sorting) data.sort((a, b) => b.created_at - a.created_at);
        return { data: structuredClone(single ? data[0] ?? null : data.slice(0, max)), error: null };
      }).then(resolve, reject);
    },
  };
  return q;
}

const stubs = {
  supabase: 'export const createClient = () => ({ from: globalThis.fixture.from });',
  telegram: `
    export const botToken = () => "offline";
    export const webhookSecret = async () => "fixture-secret";
    export const safeEqual = (a,b) => a === b;
    export const sendMessage = async (to,text) => globalThis.fixture.outbound.push({to,text});
    export const sendChatAction = async () => {};
    export const downloadFile = async () => { throw Error("unexpected download"); };
    export const sendVoiceReply = async () => { throw Error("unexpected audio"); };
  `,
  embed: 'export const embedOne = async () => null;',
  actions: 'export const detectAction = async () => ({action:"none"}); export const runAction = async () => {};',
  memory: 'export const extractAndStore = async () => ({stored:[], uncertain:[]});',
  ai: `
    export const generateWithFallback = async (ctx) => {
      globalThis.fixture.contexts.push(ctx.contents);
      globalThis.fixture.prompts.push(ctx.systemInstruction.parts[0].text);
      return {text:"Synthetic assistant reply.", provider:"fake"};
    };
    export const geminiText = async () => "";
    export const MODELS = {};
    export const transcribe = async () => { throw Error("unexpected transcription"); };
    export const describeImage = async () => { throw Error("unexpected image"); };
  `,
};
const mocks = new Map([["telegram.ts","telegram"],
  ["nl-actions.ts","actions"],["passive-memory.ts","memory"],["ai.ts","ai"]]);

globalThis.fixture = {from,outbound,contexts,prompts};
globalThis.Deno = { env: { get: () => "offline-only" }, serve: fn => { handler = fn; } };
let quota = { current_plan: "Researcher", paygo_limit: 0, plan_usage: 2, plan_limit: 1000 };
let searches = [];
let quotaReads = 0;
let fallbackStatus = 403;
let fallbackCalls = [];
let rejectTavily = false;
globalThis.fetch = async (url, opts) => {
  if (url === "https://api.tavily.com/usage") {
    quotaReads++;
    return Response.json({ account: quota });
  }
  if (url === "https://api.tavily.com/search") {
    const { query } = JSON.parse(opts.body);
    searches.push(query);
    if (rejectTavily) return new Response(null, {status:429});
    return Response.json({results:[{title:"Synthetic source",content:"Synthetic current excerpt",url:
      query.includes("iPhone") ? "https://apple.example/latest" : "https://hardware.example/prices"}]});
  }
  if (url === "https://api.firecrawl.dev/v2/search") {
    assert.equal(new Headers(opts.headers).has("Authorization"), false);
    assert.equal(opts.redirect, "error");
    const {query,limit,sources} = JSON.parse(opts.body);
    assert.equal(limit,2);
    assert.deepEqual(sources,["web"]);
    fallbackCalls.push(query);
    if (fallbackStatus !== 200) return new Response(null,{status:fallbackStatus});
    return Response.json({success:true,data:{web:[{title:"Alternative synthetic source",
      description:"Verified format, simulated excerpt",url:"https://source.example/item"}]}});
  }
  throw Error("offline test forbids all other network");
};
const bundle = await build({
  entryPoints: ["supabase/functions/telegram-webhook/index.ts"],
  bundle:true, write:false, format:"esm",
  plugins:[{name:"offline-transport-fixtures", setup(b) {
    b.onResolve({filter:/^https:\/\/esm\.sh\/.*supabase-js/}, () => ({path:"supabase", namespace:"fixture"}));
    b.onResolve({filter:/\bembed\.ts$/}, () => ({path:"embed", namespace:"fixture"}));
    b.onResolve({filter:/_shared\//}, a => {
      const key = mocks.get(a.path.split("/").at(-1));
      if (["telegram-current-search.ts", "current-search.ts", "search-evidence-reply.ts", "brain.ts"].includes(a.path.split("/").at(-1))) return;
      assert.ok(key, "unexpected shared dependency: " + a.path);
      return {path:key, namespace:"fixture"};
    });
    b.onLoad({filter:/.*/, namespace:"fixture"}, a => ({contents:stubs[a.path]}));
  }}],
});
await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"));
assert.equal(typeof handler,"function");

function update(id, text, {type="private", sender=42, signature="fixture-secret"}={}) {
  return handler(new Request("http://offline.invalid", { method:"POST",
    headers:{"X-Telegram-Bot-Api-Secret-Token":signature},
    body:JSON.stringify({update_id:id,message:{chat:{id:42,type},from:{id:sender,first_name:"Fixture"},text}})
  }));
}

assert.equal((await update(1,"Private", {signature:"not-valid"})).status,401);
await update(2,"Group", {type:"group"});
await update(3,"Other sender", {sender:9});
assert.equal(outbound.length,0);
assert.equal(contexts.length,0);
await update(4,"/start LINK42");
assert.ok(code.consumed_at && link.continuity_confirmed_at);
assert.equal(link.conversation_id,"web-thread");
await update(5,"Follow-up from Telegram.");
assert.deepEqual(contexts[0].map(m => m.parts[0].text), ["Context saved in the web app.","Follow-up from Telegram."]);
assert.deepEqual(messages.map(m => m.conversation_id), ["web-thread","web-thread","web-thread"]);
assert.equal(outbound.at(-1).text,"Synthetic assistant reply.");
assert.equal((await (await update(5,"Duplicate")).json()).duplicate,true);
assert.equal(messages.length,3);
fail = "telegram_updates";
assert.equal((await update(6,"Retry me")).status,503);
assert.equal(messages.length,3);
fail = "messages";
const previousErrorLogger = console.error;
try {
  console.error = () => {}; // This provider failure is deliberately induced.
  await update(7,"Do not claim this was saved.");
} finally {
  console.error = previousErrorLogger;
}
assert.equal(messages.length,3);
assert.doesNotMatch(outbound.at(-1).text,/Synthetic assistant reply/);
console.log("PASS: authenticated private re-link, on-thread context reads/writes, duplicate update & database failure handling");

fail = null;
const priorModelCalls = contexts.length;
const mixed = "How much is the latest iPhone?\nAlso \nLook up nvlink price range.";
await update(8,mixed);
assert.deepEqual(searches, ["latest iPhone official model and current price", "nvlink price range."]);
assert.equal(quotaReads,1);
assert.match(outbound.at(-1).text,/apple\.example\/latest/);
assert.match(outbound.at(-1).text,/hardware\.example\/prices/);
assert.equal(contexts.length,priorModelCalls,"lookup must not access the ordinary LLM");
assert.deepEqual(messages.slice(-2).map(m=>m.conversation_id), ["web-thread","web-thread"]);
await update(8,mixed);
assert.equal(searches.length,2,"duplicate must not burn a second credit");
quota.paygo_limit=20;
await update(9,mixed);
assert.equal(searches.length,2);
assert.match(outbound.at(-1).text,/couldn't verify that from current sources/);
assert.equal(fallbackCalls.length,2,"Tavily overage must use only keyless fallback");
quota.paygo_limit=0;
quota.plan_usage=999;
await update(10,mixed);
assert.equal(searches.length,2,"one known available credit must not start two lookups");
await update(11,"How much is the latest iPhone?");
assert.match(outbound.at(-1).text,/Turn on Web Search/);
assert.equal(quotaReads,3,"implicit search without opt-in must not query the provider");
fallbackStatus=200;
quota.plan_usage=1;
rejectTavily=true;
await update(12,mixed);
assert.equal(fallbackCalls.length,6);
assert.match(outbound.at(-1).text,/Sources via Firecrawl/);
assert.match(outbound.at(-1).text,/source\.example/);
assert.equal(contexts.length,priorModelCalls);
console.log("PASS: exact mixed Telegram prompt; keyless fallback on quota and upstream errors; 403 fails honestly; duplicate safe");


const searchesBeforeChat = [quotaReads, searches.length, fallbackCalls.length];
await update(13, "Can you speak Pidgin?");
await update(14, "Don't switch. Keep it in English.");
await update(15, "Can you look things up on the web?");
await update(16, "Okay, what’s next?");

assert.equal(prompts.length, priorModelCalls + 4);
assert.deepEqual(contexts.at(-1).filter(m => m.role === "user").slice(-4).map(m => m.parts[0].text), [
  "Can you speak Pidgin?", "Don't switch. Keep it in English.", "Can you look things up on the web?", "Okay, what’s next?",
]);
assert.match(prompts.at(-4), /answer without switching unless they ask you to switch/);
assert.match(prompts.at(-3), /When corrected, accept the correction and apply it immediately/);
assert.match(prompts.at(-2), /Telegram can try a live lookup/);
assert.doesNotMatch(prompts.at(-2), /NO live internet access/);
assert.match(prompts.at(-1), /give the next concrete step from the conversation/);
assert.match(prompts.at(-1), /Never claim an action you didn't take/);
assert.doesNotMatch(prompts.at(-1), /because you were there|You've been here a while/);
assert.deepEqual([quotaReads, searches.length, fallbackCalls.length], searchesBeforeChat);
assert.equal(outbound.at(-1).text, "Synthetic assistant reply.");
console.log("PASS: real Telegram prompt reaches mocked model with language correction, continuity, and honest search capability");
