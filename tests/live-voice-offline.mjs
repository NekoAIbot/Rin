import assert from "node:assert/strict";
import { test } from "node:test";
import { makeLiveVoiceHandler } from "../supabase/functions/live-voice-token/handler.ts";
import { makeLiveVoiceLifecycle } from "../src/lib/liveVoiceLifecycle.ts";

const owner = "ccef438c-8b88-47a6-9ff4-2b23685f7777";
const env = {
  RIN_LIVE_VOICE_ENABLED: "true", RIN_LIVE_VOICE_WEB_ORIGIN: "https://rin.example",
  RIN_LIVEKIT_URL: "wss://rtc.example", RIN_LIVEKIT_API_KEY: "test", RIN_LIVEKIT_API_SECRET: "n".repeat(32),
  RIN_LIVE_VOICE_USER_IDS: owner,
};
const request = (headers = {}, method = "POST") => new Request("https://api.example/live-voice-token", {
  method, headers: { Origin: "https://rin.example", Authorization: "Bearer owner-test",
    "x-rin-live-voice": "start", ...headers },
});

test("token endpoint enforces Origin, POST, explicit Start, opt-in, signed-in owner, and complete server configuration", async () => {
  let issued = 0;
  const issue = async () => { issued++; return "test-jwt"; };
  const getUser = async token => token === "owner-test" ? owner
    : token === "outsider" ? "ccef438c-8b88-47a6-9ff4-2b23685f8888" : null;
  const build = (cfg) => makeLiveVoiceHandler({ env: key => cfg[key], issue, getUser });
  const handle = build(env);
  assert.equal((await handle(request({Origin:"https://not-rin.example"}))).status, 403);
  assert.equal((await handle(request({}, "GET"))).status, 405);
  assert.equal((await handle(request({"x-rin-live-voice":"preview"}))).status, 400);
  assert.equal((await handle(request({Authorization:""}))).status, 401);
  assert.equal((await handle(request({Authorization:"Bearer forged"}))).status, 401);
  assert.equal((await handle(request({Authorization:"Bearer outsider"}))).status, 403);
  assert.equal((await build({...env, RIN_LIVE_VOICE_ENABLED:"false"})(request())).status, 503);
  assert.equal((await build({...env, RIN_LIVEKIT_URL:"ws://rtc.example"})(request())).status, 503);
  assert.equal((await build({...env, RIN_LIVE_VOICE_USER_IDS:"invalid"})(request())).status, 503);
  assert.equal(issued, 0);
  const preflight = await handle(request({}, "OPTIONS"));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), "https://rin.example");
  const okay = await handle(request());
  assert.equal(okay.status, 200);
  assert.equal(okay.headers.get("cache-control"), "no-store");
  assert.deepEqual(await okay.json(), {serverUrl:"wss://rtc.example",participantToken:"test-jwt"});
  assert.equal(issued, 1);
});

test("token admission chooses random per-call identity and private room instead of ever trusting client names", async () => {
  let ids = [];
  const handle = makeLiveVoiceHandler({ env: key => env[key], getUser: async () => owner,
    issue: async (_cfg, identity, room) => { ids.push([identity,room]); return "test-jwt"; },
  });
  const spoof = () => new Request("https://api.example", { method:"POST", headers:request().headers,
    body:JSON.stringify({ room:"victim-room", identity:owner, agents:[{agentName:"different"}] }) });
  await handle(spoof()); await handle(spoof());
  assert.ok(ids.every(([identity,room]) => /^user-/.test(identity) && /^rin-voice-/.test(room)
    && !identity.includes(owner) && !room.includes(owner) && !room.includes("victim")));
  assert.notEqual(ids[0][0],ids[1][0]); assert.notEqual(ids[0][1],ids[1][1]);
});

const settle = () => new Promise(resolve => setImmediate(resolve));
const latch = () => {
  let release;
  const pending = new Promise(resolve => { release=resolve; });
  return { pending, release };
};

function fake(overrides={}) {
  const log=[];
  const mic = {stop(){log.push("stop");},onEnd(cb){ this.end=cb; }};
  let ready, disconnect;
  const room={ connect: async()=>log.push("connect"), ready: cb=>{ready=cb;return ()=>{ready=undefined;};},
    onEnd:cb=>{disconnect=cb;return()=>{disconnect=undefined;};}, publish:async()=>log.push("publish"),
    disconnect(){log.push("disconnect");}};
  const session = makeLiveVoiceLifecycle({
    eligible:()=>true,issue: async()=>({serverUrl:"wss://rtc.example",participantToken:"owner-test"}),
    room:async()=>room, microphone:async()=>{log.push("mic");return mic;},show:x=>log.push(x),...overrides,
  });
  return {session, log, mic, room, agent:x=>ready?.(x), disconnect:()=>disconnect?.()};
}

test("only a ready audio agent enables the mic, its live states update, and unexpected loss stops before disconnect", async () => {
  const f = fake();
  await f.session.start();
  f.agent(undefined);
  assert.deepEqual(f.log,["connecting","connect"]);
  f.agent("listening"); await settle();
  assert.deepEqual(f.log,["connecting","connect","permission","mic","joining","publish","listening"]);
  f.agent("speaking"); assert.equal(f.log.at(-1),"speaking");
  f.agent("listening"); // server reported barge-in/state transition; no client mic restart
  assert.equal(f.log.filter(x=>x==="mic").length,1);
  f.disconnect();
  assert.deepEqual(f.log.slice(-3),["stop","disconnect","ended"]);
});

test("End while browser permission is pending stops late tracks and publishes nothing", async () => {
  const permission=latch();
  const f=fake({microphone:()=>permission.pending});
  await f.session.start(); f.agent("listening");
  f.session.end(); permission.release(f.mic); await settle();
  assert.deepEqual(f.log,["connecting","connect","permission","disconnect","ended","stop"]);
});

test("End during pending token does not connect and launch new microphone", async () => {
  const token=latch(); let sig;
  const f=fake({issue:(signal)=>{sig=signal;return token.pending;}});
  const task=f.session.start(); f.session.end();
  assert.equal(sig.aborted,true);
  token.release({serverUrl:"wss://rtc.example",participantToken:"token"}); await task;
  assert.deepEqual(f.log,["connecting","ended"]);
});

test("microphone failure, hidden surface before agent readiness and disposal are fail-closed", async () => {
  const f=fake({microphone:async()=>{throw new Error("denied");}});
  await f.session.start();f.agent("listening");await settle();
  assert.equal(f.log.at(-1),"unavailable");
  assert.ok(!f.log.includes("publish"));
  let visible=true;
  const g=fake({eligible:()=>visible});
  await g.session.start();visible=false;g.agent("listening");g.session.dispose();
  assert.ok(!g.log.includes("mic"));
  assert.equal(g.log.at(-1),"disconnect");
});

test("a second explicit start is ignored while a call runs; loss of a usable state ends it", async () => {
  const f=fake();
  await f.session.start();await f.session.start();f.agent("listening");await settle();f.agent("initializing");
  assert.equal(f.log.filter(x=>x==="connect").length,1);
  assert.deepEqual(f.log.slice(-3),["stop","disconnect","unavailable"]);
});
