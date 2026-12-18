import assert from "node:assert/strict";
import { build } from "esbuild";

import {createHash} from "node:crypto";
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


// Tiny test-only silent Opus and MP3 generated with ffmpeg.
const audio = Buffer.from("T2dnUwACAAAAAAAAAADCBLJHAAAAAPGoPhgBE09wdXNIZWFkAQE4AcBdAAAAAABPZ2dTAAAAAAAAAAAAAMIEskcBAAAAPf6ZXQE9T3B1c1RhZ3MMAAAATGF2ZjYxLjcuMTAzAQAAAB0AAABlbmNvZGVyPUxhdmM2MS4xOS4xMDEgbGlib3B1c09nZ1MABLgmAAAAAAAAwgSyRwIAAAC/0OhZCwMDAwMDAwMDAwMD2P/+2P/+2P/+2P/+2P/+2P/+2P/+2P/+2P/+2P/+2P/+", "base64");
const wav = Buffer.alloc(44 + 1600);
wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8,4); wav.write("WAVEfmt ",8);
wav.writeUInt32LE(16,16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
wav.writeUInt32LE(8000,24); wav.writeUInt32LE(16000,28); wav.writeUInt16LE(2,32);
wav.writeUInt16LE(16,34); wav.write("data",36); wav.writeUInt32LE(1600,40);
const mp3 = Buffer.from("SUQzBAAAAAAAIlRTU0UAAAAOAAADTGF2ZjYxLjcuMTAzAAAAAAAAAAAAAAD/84TAAAAAAAAAAAAASW5mbwAAAA8AAAALAAAE4AA7Ozs7Ozs7OztOTk5OTk5OTk5iYmJiYmJiYmJ2dnZ2dnZ2dnaJiYmJiYmJiYmdnZ2dnZ2dnZ2xsbGxsbGxsbHExMTExMTExMTY2NjY2NjY2Njs7Ozs7Ozs7Oz///////////8AAAAATGF2YzYxLjE5AAAAAAAAAAAAAAAAJAPAAAAAAAAABOAnh267AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/80TEAAAAA0gAAAAATEFNRTMuMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TEUwAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TEpgAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVMQU1FMy7/80TErAAAA0gAAAAAMTAwVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80TErAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/80TErAAAA0gAAAAAVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVU=", "base64");
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j1vkAAAAASUVORK5CYII=", "base64");

const stubs = {
 supabase:'export const createClient = () => ({ from: globalThis.fixture.from });',
 embed:'export const embedOne = async () => null;',
 external:'export const TOOLS = []; export const executeTool = async () => { throw Error("unexpected tool"); };',
 actions:'export const detectAction = async (_, text) => { globalThis.fixture.actions.push(text); return { action: "none" }; }; export const runAction = async () => {};',
 memory:'export const extractAndStore = async () => ({stored:[], uncertain:[]});',
};
const mocked = {"embed.ts":"embed","external-tools.ts":"external","nl-actions.ts":"actions","passive-memory.ts":"memory"};
const actions=[];
const attachments = new Map([["voice",audio],["photo",png],["invalid",Buffer.from("bad bytes")]]);
const fileRequests=[];
const mediaRequests=[];
const attemptedVoice=[];
const synthesis=[];
let transcript = JSON.stringify({transcript:"Please continue our example."});
let geminiStatus=200;
let finishReason="STOP";
let speechBytes=audio;
let speechMime="audio/ogg; codecs=opus";
let delivery="voice";
globalThis.fixture={from,actions};
const env = { TELEGRAM_BOT_TOKEN:"offline-token",GEMINI_API_KEY:"offline-key",SUPABASE_URL:"https://db.invalid",TTS_SHARED_SECRET:"offline-shared",SUPABASE_SERVICE_ROLE_KEY:"offline-role" };
globalThis.Deno = {env:{get:key=>env[key]},serve:fn=>{handler=fn;}};
globalThis.fetch = async (url, options={}) => {
 const u = String(url);
 if (u==="https://api.telegram.org/botoffline-token/getFile") {
   const id=JSON.parse(options.body).file_id;
   fileRequests.push(id);
   return Response.json({ok:true,result:{file_path:"fixtures/"+id}});
 }
 if (u.startsWith("https://api.telegram.org/file/botoffline-token/fixtures/")) {
   const id=u.split("/").at(-1);
   if (!attachments.has(id)) return new Response(null,{status:404});
   return new Response(attachments.get(id));
 }
 if (u==="https://api.telegram.org/botoffline-token/sendChatAction") return Response.json({ok:true,result:true});
 if (u==="https://api.telegram.org/botoffline-token/sendMessage") {
   const {chat_id,text}=JSON.parse(options.body);
   outbound.push({to:chat_id,text});
   return Response.json({ok:true,result:{message_id:outbound.length}});
 }
 if (u==="https://api.telegram.org/botoffline-token/sendVoice") {
   const item=options.body.get("voice");
   attemptedVoice.push({name:item.name, mime:item.type, bytes:Buffer.from(await item.arrayBuffer())});
   assert.equal(options.body.get("chat_id"),"42");
   if (delivery==="network") throw Error("fixture network loss");
   return Response.json({ok:true,result:delivery==="voice"?{voice:{file_id:"fake-delivery"}}:{audio:{file_id:"not-voice"}}});
 }
 if (u.startsWith("https://generativelanguage.googleapis.com/v1beta/models/") && u.endsWith(":generateContent")) {
   const body=JSON.parse(options.body);
   const part=body.contents[0]?.parts[0]?.inlineData;
   if (!part) {
     contexts.push(body.contents);
     return Response.json({candidates:[{finishReason:"STOP",content:{parts:[{text:"Synthetic written reply."}]}}]});
   }
   mediaRequests.push(body);
   if (geminiStatus!==200) return new Response(null,{status:geminiStatus});
   return Response.json({candidates:[{
      finishReason,
      content:{parts:[{text:part.mimeType.startsWith("audio/")?transcript:"Synthetic image description."}]},
   }]});
 }
 if (u.startsWith("https://db.invalid/rest/v1/tts_endpoint?")) {
   return Response.json([{url:"https://tts.invalid/speak",updated_at:new Date().toISOString()}]);
 }
 if (u==="https://tts.invalid/speak") {
   assert.equal(options.headers.Accept,"audio/ogg, audio/mpeg");
   synthesis.push(JSON.parse(options.body).text);
   return new Response(speechBytes,{headers:{"Content-Type":speechMime}});
 }
 throw Error("Unexpected offline URL: "+u);
};
const bundle = await build({
 entryPoints:["supabase/functions/telegram-webhook/index.ts"], bundle:true,write:false,format:"esm",
 plugins:[{name:"offline",setup(b) {
  b.onResolve({filter:/^https:\/\/esm\.sh\/.*supabase-js/},()=>({path:"supabase",namespace:"fixture"}));
  b.onResolve({filter:/\.ts$/},a=>{
    const key=mocked[a.path.split("/").at(-1)];
    if(key) return {path:key,namespace:"fixture"};
  });
  b.onLoad({filter:/.*/,namespace:"fixture"},a=>({contents:stubs[a.path]}));
 }}],
});
await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].text).toString("base64"));
const signature=createHash("sha256").update("rin-telegram:offline-token").digest("base64url");
function update(update_id, fields, type="private", sender=42, signed=signature) {
 return handler(new Request("http://offline.invalid",{method:"POST",
  headers:{"X-Telegram-Bot-Api-Secret-Token":signed},
  body:JSON.stringify({update_id,message:{chat:{id:42,type},from:{id:sender,first_name:"Fixture"},...fields}})}));
}
const voice={voice:{file_id:"voice",file_size:audio.length,mime_type:"application/octet-stream"}};
const photo={photo:[{file_id:"photo",file_size:png.length}],caption:"What is this?"};
let id=1;
assert.equal((await update(id++,voice,"private",42,"invalid")).status,401);
await update(id++,voice,"group");
await update(id++,photo,"private",33);
assert.equal(fileRequests.length,0);
assert.equal(mediaRequests.length,0);
console.log("PASS auth and private sender gate before media downloads");

await update(id++,voice);
assert.equal(mediaRequests[0].contents[0].parts[0].inlineData.mimeType,"audio/ogg");
assert.deepEqual(Buffer.from(mediaRequests[0].contents[0].parts[0].inlineData.data,"base64"),audio);
assert.equal(contexts[0].at(-1).parts[0].text,"Please continue our example.");
assert.equal(messages.at(-1).content,"Synthetic written reply.");
assert.equal(attemptedVoice.length,0);
await update(id-1,voice);
assert.equal(mediaRequests.length,1);
console.log("PASS real voice route carries audio bytes to a media model once and consumes only transcript");

const beforeInvalid=[contexts.length,actions.length,messages.length];
for (const [value,status,end,field,expected] of [
 [JSON.stringify({transcript:""}),200,"STOP",voice,/couldn’t make out/],
 ["not valid JSON",200,"STOP",voice,/couldn’t verify/],
 [transcript,429,"STOP",voice,/busy/],
 [transcript,200,"MAX_TOKENS",voice,/couldn’t transcribe/],
 [transcript,200,"STOP",{voice:{file_id:"invalid"}},/audio format/],
 [transcript,200,"STOP",{voice:{file_id:"voice",file_size:7*1024*1024}},/too large/],
]) {
 transcript=value;geminiStatus=status;finishReason=end;
 await update(id++,field);
 assert.match(outbound.at(-1).text,expected);
 assert.deepEqual([contexts.length,actions.length,messages.length],beforeInvalid);
}
geminiStatus=200;finishReason="STOP";transcript=JSON.stringify({transcript:"Example transcript."});
console.log("PASS silence, malformed transcript, failed provider, truncated provider, bad bytes and oversize do not become turns or actions");

const priorChat=contexts.length;
await update(id++,photo);
assert.equal(mediaRequests.at(-1).contents[0].parts[0].inlineData.mimeType,"image/png");
assert.deepEqual(Buffer.from(mediaRequests.at(-1).contents[0].parts[0].inlineData.data,"base64"),png);
assert.match(mediaRequests.at(-1).contents[0].parts[1].text,/What is this/);
assert.equal(messages.at(-1).content,"Synthetic image description.");
assert.equal(messages.at(-1).conversation_id,"web-thread");
assert.equal(contexts.length,priorChat);
geminiStatus=403;
await update(id++,photo);
assert.match(outbound.at(-1).text,/couldn’t analyze/);
assert.equal(contexts.length,priorChat);
geminiStatus=200;
console.log("PASS real photo route carries actual PNG and caption; failure does not invent analysis");

link.metadata={voice_mode:"on"};
await update(id++,voice);
assert.equal(attemptedVoice.length,1);
assert.deepEqual(attemptedVoice[0],{name:"rin.ogg",mime:"audio/ogg",bytes:audio});
assert.equal(outbound.at(-1).text,"Synthetic written reply.");
speechBytes=mp3;speechMime="audio/mpeg";
await update(id++,voice);
assert.deepEqual(attemptedVoice[1],{name:"rin.mp3",mime:"audio/mpeg",bytes:mp3});
speechBytes=wav;speechMime="audio/wav";
await update(id++,voice);
speechMime="audio/mpeg";
await update(id++,voice);
assert.equal(attemptedVoice.length,2);
assert.equal(outbound.at(-1).text,"Synthetic written reply.");
console.log("PASS actual sendVoice multipart receives real Opus/MP3, WAV or mislabeled WAV keeps text only");

speechBytes=audio;speechMime="audio/ogg";
for(const result of ["not-voice","network"]) {
 delivery=result;
 const count=outbound.length;
 await update(id++,voice);
 assert.equal(outbound.length,count+1);
 assert.equal(outbound.at(-1).text,"Synthetic written reply.");
}
delivery="voice";
assert.equal(attemptedVoice.length,4);
link.metadata={voice_mode:"always"};
const priorSynthesis=synthesis.length;
await update(id++,photo);
assert.equal(synthesis.length,priorSynthesis);
console.log("PASS failed/unconfirmed voice delivery leaves one written reply; photo stays text-only");
