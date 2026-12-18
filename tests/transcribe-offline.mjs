import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const entry = "supabase/functions/transcribe/index.ts";
for (const match of (await readFile(entry, "utf8")).matchAll(/from "([^"]+\.ts)"/g)) {
  if (match[1].startsWith(".")) assert.equal(existsSync(resolve("supabase/functions/transcribe",match[1])),true,match[1]);
}
const imports = {
  auth: `
    export const corsHeaders={"Access-Control-Allow-Origin":"*"};
    export const requireUser=async req=>req.headers.has("authorization") ? {user:{id:"synthetic"}} : new Response(null,{status:401});
    export const isAuthResponse=auth=>auth instanceof Response;
  `,
  ai: `export const transcribe=async (...args)=>{fixture.calls.push(args);return {text:fixture.text};}`,
  supabase: `export const createClient=()=>{throw Error("No service connection expected")};`,
};
let handler;
globalThis.Deno={env:{get:()=>undefined},serve(fn){handler=fn}};
globalThis.fixture={calls:[],text:"Synthetic speech"};
const bundle=await build({
  entryPoints:[entry],bundle:true,format:"cjs",platform:"node",write:false,
  plugins:[{name:"in-memory-edge",setup(b){
    b.onResolve({filter:/^https:\/\//},()=>({path:"supabase",namespace:"mock"}));
    b.onResolve({filter:/^\.\.\/_shared\/(ai|auth)\.ts$/},({path})=>({path:path.split("/").at(-1).split(".")[0],namespace:"mock"}));
    b.onLoad({filter:/.*/,namespace:"mock"},({path})=>({contents:imports[path],loader:"js"}));
  }}],
});
new Function(bundle.outputFiles[0].text)();
const request=(mime,bytes,{authorization=true,filename="recording.webm"}={})=>{
  const form=new FormData();
  form.append("audio",new Blob([bytes],{type:mime}),filename);
  return new Request("https://stage.invalid/transcribe",{method:"POST",
    headers:authorization?{authorization:"Bearer synthetic"}:{},body:form});
};
try {
  assert.equal((await handler(new Request("https://stage.invalid",{method:"OPTIONS"}))).headers.get("Access-Control-Allow-Methods"),"POST, OPTIONS");
  assert.equal((await handler(new Request("https://stage.invalid"))).status,405);
  assert.equal((await handler(request("audio/webm","test",{authorization:false}))).status,401);
  assert.equal((await handler(request("audio/webm",""))).status,400);
  assert.equal((await handler(request("image/png","test"))).status,415);
  assert.equal(fixture.calls.length,0);

  const r=await handler(request("audio/webm;codecs=opus","webm-bytes",{filename:"ignored-user-file.webm"}));
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{text:"Synthetic speech"});
  assert.equal(fixture.calls[0][0],Buffer.from("webm-bytes").toString("base64"));
  assert.equal(fixture.calls[0][1],"audio/webm");
  assert.equal(fixture.calls[0][3],"transcribe:webm");

  const m4a=await handler(request("audio/mp4;codecs=mp4a.40.2","mp4-container",{filename:"recording.m4a"}));
  assert.equal(m4a.status,200);
  assert.equal(fixture.calls[1][1],"audio/m4a");

  fixture.text="";
  const noSpeech=await handler(request("audio/ogg","ogg-container"));
  assert.equal(noSpeech.status,502);
  assert.deepEqual(await noSpeech.json(),{error:"Transcription failed"});
  console.log("PASS real Edge entry: auth, validation, normalized audio containers and no fabricated transcript");
} finally {
  delete globalThis.fixture;delete globalThis.Deno;
}
