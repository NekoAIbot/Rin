import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.RIN_TEST_DOM_MODULE || "jsdom");
const stubs = {
  useAuth: "export const useAuth=()=>({user:fixture.user});",
  useProfile: "export const useProfile=()=>({profile:null});",
  useDeviceContext: "export const useDeviceContext=()=>({timeOfDay:'morning',network:{online:true}});",
  useUserSettings: "export const useUserSettings=()=>({settings:{voice_enabled:false}});",
  useAIChat: "export const useAIChat=()=>({isStreaming:false,streamChat:()=>{throw Error('Unexpected text request')}});",
  useMemorySystem: "export const useMemorySystem=()=>({analyzeEmotion:async()=>({}),extractMemory:async()=>{}});",
  useSpeechRecognition: "export const useSpeechRecognition=()=>({phase:'idle',startRecognition:async()=>{},toggleRecognition:()=>{},cancelRecognition:()=>{}});",
  useSpeechSynthesis: "export const useSpeechSynthesis=()=>({speak:()=>{},cancel:()=>{}});",
  Messages: "export function Messages({messages}){return <div>{messages.map((m,i)=><p key={i}>{m.message}</p>)}</div>}",
  ConversationHistory: "export function ConversationHistory({conversations,onSelectConversation}){return <nav>{conversations.map(v=><button key={v.id} onClick={()=>onSelectConversation(v)}>{v.title}</button>)}</nav>}",
  ProactiveInsightsBanner: "export const ProactiveInsightsBanner=()=>null;",
  LiveVoicePilot: "export default function LiveVoicePilot(){return <div data-voice-pilot='true'>Voice pilot fixture</div>}",
  AuroraOrb: "export const AuroraOrb=()=>null;", SmartCards: "export const SmartCards=()=>null;",
  SuggestionCards: "export const SuggestionCards=()=>null;", ActivityTimeline:"export const ActivityTimeline=()=>null;",
  client: `export const supabase={
    functions:{invoke:async(name,request)=>{
      if(name!=="multimodal") throw Error("Unexpected endpoint");
      fixture.calls.push(request.body);
      if(fixture.defer) await new Promise(resolve=>fixture.unblock=resolve);
      if(request.signal.aborted) { fixture.aborted++; return {error:"abort"}; }
      return fixture.fail ? {error:"provider failure"} : {data:{result:"Synthetic dot"}};
    }},
    from(table){
      const q={ rows:null,id:null,signal:null, select(){return q},eq(col,id){q.id=id;return q},
        order(){return q},single(){return q},insert(rows){q.rows=rows;return q},
        abortSignal(signal){q.signal=signal;return q},
        then(ok,err){return Promise.resolve().then(()=>{
          if(q.signal?.aborted) return {error:"abort"};
          if(table==="conversations"&&q.rows){const row={...q.rows,id:"new-thread"};fixture.conversations.push(row);return {data:row}}
          if(table==="conversations") return {data:[...fixture.conversations]};
          if(q.rows){const rows=q.rows.map(row=>({...row,id:"m"+(++fixture.counter)}));fixture.saved.push(...rows);return {data:rows}}
          return {data:fixture.saved.filter(row=>row.conversation_id===q.id)};
        }).then(ok,err)},
      };return q;
    },
  };`,
};
const bundle=await build({
  stdin:{loader:"tsx",resolveDir:process.cwd(),contents:`
    import {createRoot} from "react-dom/client";
    import {Home} from "@/components/home/Home";
    import {ChatWindow} from "@/components/ChatWindow";
    globalThis.fixture={calls:[],saved:[],counter:0,aborted:0,navigations:[],user:{id:"synthetic-user"},
      conversations:[{id:"alpha",title:"Thread alpha"},{id:"beta",title:"Thread beta"}]};
    const root=createRoot(document.getElementById("root"));
    globalThis.mount=surface=>root.render(surface==="home" ? <Home onNavigate={x=>fixture.navigations.push(x)} showLiveVoicePilot/> : <ChatWindow/>);
  `},
  bundle:true,write:false,platform:"browser",jsx:"automatic",format:"iife",
  plugins:[{name:"fixture-transports",setup(b){
    b.onResolve({filter:/.*/},args=>{
      const name=args.path.split("/").at(-1);
      if(args.path==="@/integrations/supabase/client" || (name!=="client" && Object.hasOwn(stubs,name)))
        return {path:name,namespace:"fixture"};
      if(args.path.startsWith("@/")) return b.resolve(resolve("src",args.path.slice(2)),{kind:args.kind,resolveDir:process.cwd()});
    });
    b.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:stubs[path],loader:"jsx",resolveDir:process.cwd()}));
  }}],
});
const virtualConsole=new VirtualConsole();
const errors=[];
virtualConsole.on("jsdomError",e=>errors.push(e.message));
const dom=new JSDOM('<div id="root"></div>',{ runScripts:"outside-only",
  url:"https://rin-test.invalid",pretendToBeVisual:true,virtualConsole });
const w=dom.window,d=w.document;
const external=[];
w.fetch=url=>{external.push(url);throw Error("Unexpected network")};
w.URL.createObjectURL=()=>"blob:fixture-image";
w.URL.revokeObjectURL=()=>{};
w.eval(bundle.outputFiles[0].text);
const expectedPNG="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUvkAAAAASUVORK5CYII=";
const file=new w.File([Buffer.from(expectedPNG,"base64")],"fixture.png",{type:"image/png"});
const invalid=new w.File(["not an image"],"notes.txt",{type:"text/plain"});
const tick=()=>new Promise(ok=>setTimeout(ok,10));
const until=async (predicate,label)=>{for(let i=0;i<100;i++){if(predicate())return;await tick()}throw Error("Timed out: "+label)};
const button=name=>[...d.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")===name||b.textContent.trim()===name);
const text=value=>[...d.querySelectorAll("p")].some(p=>p.textContent===value);
const textarea=()=>d.querySelector("textarea");
const inputOf=name=>[...d.querySelectorAll('input[type="file"]')].find(b=>b.getAttribute("aria-label")===name);
const choose=async name=>{
  await until(()=>button(name),name);
  const input=inputOf(name==="Attach an image"?"Image picker":"Camera image picker");
  let opened=0; input.click=()=>opened++;
  button(name).click();
  assert.equal(opened,1,"button should synchronously open chosen native input");
  return input;
};
const chooseFiles=(input,files)=>{
  Object.defineProperty(input,"files",{configurable:true,value:files});
  input.dispatchEvent(new w.Event("change",{bubbles:true}));
};
const fill=async value=>{
  await until(textarea,"textarea");
  Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,"value").set.call(textarea(),value);
  textarea().dispatchEvent(new w.Event("input",{bubbles:true}));
  await tick();
};
const send=()=>button("Send message");
const remove=()=>button("Remove image");
try {
  w.mount("home");
  await until(()=>d.querySelector("[data-voice-pilot]"),"Home voice pilot");
  await fill("What is this?");
  chooseFiles(await choose("Take or choose a photo"),[]);
  await tick();
  assert.equal(textarea().value,"What is this?");
  assert.equal(w.fixture.calls.length,0);
  chooseFiles(await choose("Attach an image"),[invalid]);
  await tick();
  assert.equal(remove(),undefined);
  assert.equal(w.fixture.calls.length,0);
  chooseFiles(await choose("Attach an image"),[file]);
  await until(remove,"Home handed image to Chat");
  assert.equal(d.querySelector("[data-voice-pilot]"),null,"live-voice pilot stops before Chat opens");
  assert.equal(textarea().value,"What is this?");
  remove().click();
  await until(()=>!remove(),"removed attachment");
  assert.equal(textarea().value,"What is this?");
  assert.equal(w.fixture.calls.length,0);
  const nativeCamera=await choose("Take or choose a photo");
  assert.equal(nativeCamera.getAttribute("capture"),"environment");
  chooseFiles(nativeCamera,[file]);
  await until(()=>d.querySelector('img[alt="Selected image preview"]'),"preview");
  send().click();
  await until(()=>text("Synthetic dot"),"new thread analysis");
  assert.equal(w.fixture.calls.length,1);
  assert.equal(w.fixture.calls[0].image_data,"data:image/png;base64,"+expectedPNG);
  assert.equal(w.fixture.calls[0].prompt,"What is this?");
  const savedContent=()=>Array.from(w.fixture.saved,x=>[x.conversation_id,x.content]);
  assert.deepEqual(savedContent(),[["new-thread","[Image attached] What is this?"],["new-thread","Synthetic dot"]]);
  assert.equal(w.fixture.navigations.length,0);
  w.mount("chat");
  await until(()=>button("Thread alpha")&&!button("Home"),"loaded root Chat history");
  button("Thread alpha").click();
  await tick();
  chooseFiles(await choose("Attach an image"),[file]);
  await until(()=>remove()&&!send().disabled,"selected picture");
  w.fixture.fail=true;send().click();
  await until(()=>w.fixture.calls.length===2&&!send().disabled,"provider failure returned");
  assert.equal(w.fixture.saved.length,2);
  w.fixture.fail=false;send().click();
  await until(()=>text("Synthetic dot"),"picture retry");
  assert.equal(w.fixture.calls[2].prompt,undefined);
  assert.deepEqual(savedContent().slice(2),[["alpha","[Image attached]"],["alpha","Synthetic dot"]]);
  const stalePicker=await choose("Attach an image");
  button("Thread beta").click();
  await until(()=>!stalePicker.isConnected,"picker invalidated on thread switch");
  chooseFiles(stalePicker,[file]);
  await tick();
  assert.equal(remove(),undefined);
  chooseFiles(await choose("Attach an image"),[file]);
  await until(()=>remove()&&!send().disabled,"second thread attachment");
  w.fixture.defer=true; send().click();
  await until(()=>w.fixture.unblock,"provider pending");
  button("Thread alpha").click();await tick();
  w.fixture.unblock();
  await until(()=>w.fixture.aborted===1,"provider aborted");
  assert.equal(w.fixture.saved.length,4);
  assert.equal(remove(),undefined);
  assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
  console.log("Offline DOM passed: both picker entry points, cancel/invalid/remove, preserved draft, explicit image-only send, scoped history, provider failure/retry, stale picker, and canceled response.");
} finally { w.close(); }
