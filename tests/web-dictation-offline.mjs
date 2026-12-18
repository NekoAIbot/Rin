import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const { JSDOM, VirtualConsole } = createRequire(import.meta.url)(process.env.RIN_TEST_DOM_MODULE || "jsdom");
const stubs = {
  useAuth: "export const useAuth=()=>({user:fixture.user});",
  useProfile: "export const useProfile=()=>({profile:null});",
  useDeviceContext: "export const useDeviceContext=()=>({timeOfDay:'morning',network:{online:true}});",
  useUserSettings: "export const useUserSettings=()=>({settings:{voice_enabled:false}});",
  useAIChat: "export const useAIChat=()=>({isStreaming:false,streamChat:async x=>{fixture.sends.push(x.messages.at(-1).content);await x.onDone()}});",
  useMemorySystem: "export const useMemorySystem=()=>({analyzeEmotion:async()=>({responseMode:'default'}),extractMemory:async()=>{}});",
  useSpeechSynthesis: "export const useSpeechSynthesis=()=>({speak:()=>{},cancel:()=>{}});",
  useConversations: `import {useState} from 'react';
    const conversations=[{id:'thread-b',title:'Thread B'}], messages=[];
    export const useConversations=()=>{
      const [currentConversation,setCurrent]=useState({id:'thread-a'});
      return {currentConversation, conversations,messages,
        selectConversation:setCurrent, createConversation: async()=>({id:'new'}),
        deleteConversation:async()=>{},addMessage:async()=>({id:'saved'})};
    };`,
  Messages:"export const Messages=()=>null;",
  ConversationHistory:`export function ConversationHistory({conversations,onSelectConversation}) {
    return <button onClick={()=>onSelectConversation(conversations[0])}>Thread B</button>;
  }`,
  ProactiveInsightsBanner: "export const ProactiveInsightsBanner=()=>null;",
  AuroraOrb: "export const AuroraOrb=()=>null;",
  SmartCards: "export const SmartCards=()=>null;",
  SuggestionCards: "export const SuggestionCards=()=>null;",
  ActivityTimeline: "export const ActivityTimeline=()=>null;",
  Multimodal: "export const Multimodal=()=>null;",
  Reports: "export default function Reports(){return null}",
  client: `export const supabase={
    functions:{invoke:(name,request)=>new Promise(resolve=>{
      if(name!=="transcribe") throw Error("Unexpected endpoint");
      fixture.uploads.push({clip:request.body.get("audio"),signal:request.signal,resolve});
    })},
    from:()=>{throw Error("Unexpected database call")},
  };`,
};
const bundle = await build({
  stdin: { loader: "tsx", resolveDir: process.cwd(), contents: `
    import { act, StrictMode } from "react";
    import { createRoot } from "react-dom/client";
    import { Home } from "@/components/home/Home";
    import { ChatWindow } from "@/components/ChatWindow";
    import Workspace from "@/pages/Workspace";
    globalThis.fixture={user:{id:"synthetic-user"},uploads:[],sends:[]};
    const root=createRoot(document.getElementById("root"));
    globalThis.mount=async which=>{
      globalThis.IS_REACT_ACT_ENVIRONMENT=true;
      try {
        await act(async ()=>root.render(<StrictMode>{which==="home" ? <Home onNavigate={()=>{}}/> :
          which==="workspace" ? <Workspace/> : which==="chat" ? <ChatWindow/> : null}</StrictMode>));
      } finally {
        globalThis.IS_REACT_ACT_ENVIRONMENT=false;
      }
    };
  ` },
  bundle:true, write:false, platform:"browser", jsx:"automatic", format:"iife",
  plugins:[{name:"in-memory-services",setup(b){
    b.onResolve({filter:/.*/},args=>{
      const name=args.path.split("/").at(-1);
      if(args.path==="@/integrations/supabase/client" || (name!=="client" && Object.hasOwn(stubs,name)))
        return {path:name,namespace:"fixture"};
      if(args.path.startsWith("@/")) return b.resolve(resolve("src",args.path.slice(2)),{kind:args.kind,resolveDir:process.cwd()});
    });
    b.onLoad({filter:/.*/,namespace:"fixture"},({path})=>({contents:stubs[path],loader:"jsx",resolveDir:process.cwd()}));
  }}],
});
const virtualConsole = new VirtualConsole();
const errors = [];
virtualConsole.on("jsdomError", e=>errors.push(e.message));
const dom = new JSDOM('<div id="root"></div>',{runScripts:"outside-only",url:"https://rin-test.invalid",pretendToBeVisual:true,virtualConsole});
const w=dom.window,d=w.document;
w.MessageChannel = class {
  port1 = { onmessage: null };
  port2 = { postMessage: () => setTimeout(() => this.port1.onmessage?.(),0) };
};
const requests=[];
const recordings=[];
let visibility="visible", mime="audio/webm;codecs=opus", stopDelay=0;
Object.defineProperty(d,"visibilityState",{configurable:true,get:()=>visibility});
Object.defineProperty(w.navigator,"mediaDevices",{value:{getUserMedia:()=>new Promise((resolve,reject)=>requests.push({resolve,reject}))}});
w.fetch=()=>{throw Error("Network is not allowed in this test")};
class MockRecorder {
  static isTypeSupported(x){return x===mime}
  constructor(stream,options={}) {
    this.stream=stream; this.mimeType=options.mimeType||mime; this.state="inactive";
    recordings.push(this);
  }
  start(){this.state="recording"}
  stop(){
    this.state="inactive";
    setTimeout(()=>{
      this.ondataavailable?.({data:new w.Blob([new Uint8Array(3500)],{type:this.mimeType})});
      this.onstop?.();
    },stopDelay);
  }
}
w.MediaRecorder=MockRecorder;
const stream=()=>{
  const track=new w.EventTarget();
  track.readyState="live";
  track.numStops=0;
  track.stop=()=>{track.numStops++;track.readyState="ended"};
  return {track,getTracks:()=>[track],getAudioTracks:()=>[track]};
};
w.eval(bundle.outputFiles[0].text);
const tick=()=>new Promise(ok=>setTimeout(ok,10));
const until=async(f,label)=>{for(let i=0;i<90;i++){if(f())return;await tick()}throw Error("Timed out: "+label)};
const button=name=>[...d.querySelectorAll("button")].find(b=>b.getAttribute("aria-label")===name || b.textContent.trim()===name);
const status=()=>d.querySelector('[role="status"]')?.textContent??"";
const field=()=>d.querySelector("textarea");
const fill=async value=>{
  await until(field,"editable draft");
  Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,"value").set.call(field(),value);
  field().dispatchEvent(new w.Event("input",{bubbles:true}));
  await tick();
};
const click=async name=>{await until(()=>button(name) && !button(name).disabled,name);button(name).click();};
const start=async()=>{
  const span=requests.length;
  await click("Start dictation");
  await until(()=>requests.length===span+1 && /Waiting for the microphone/.test(status()),"permission pending");
  return requests[span];
};
const ready=async request=>{
  const live=stream();request.resolve(live);
  await until(()=>/Listening/.test(status()),"visible listening");
  assert.equal(live.track.readyState,"live");
  return live;
};
const idle=()=>until(()=>!status(),"dictation idle");
try {
  await w.mount("home");
  await click("Dictate in Rin");
  await until(()=>requests.length===1 && /Waiting for the microphone/.test(status()),"Home started exactly one permission request in StrictMode");
  assert.doesNotMatch(status(),/Listening/);
  await click("Cancel microphone request");
  await idle();
  const next=await start();
  const active=await ready(next);
  const old=stream(); requests[0].resolve(old);
  await until(()=>old.track.numStops===1,"late first stream stopped");
  assert.equal(active.track.numStops,0,"late first request cannot close newer stream");
  await fill("my note");
  field().dispatchEvent(new w.KeyboardEvent("keydown",{key:"Enter",bubbles:true,cancelable:true}));
  assert.equal(w.fixture.sends.length,0);
  await click("Finish dictation");
  await until(()=>w.fixture.uploads.length===1,"deliberate Finish uploaded once");
  await until(()=>/Transcribing/.test(status()),"transcribing is distinct from listening");
  assert.equal(active.track.numStops,1,"finish stopped active track before response");
  assert.equal(w.fixture.uploads[0].clip.name,"recording.webm");
  assert.equal(w.fixture.uploads[0].clip.type,"audio/webm");
  await fill("my updated note");
  w.fixture.uploads[0].resolve({data:{text:"draft words"}});
  await until(()=>field().value==="my updated note draft words","existing draft preserved");
  assert.equal(w.fixture.sends.length,0,"never auto-send");
  await click("Send message");
  await until(()=>w.fixture.sends.length===1,"explicit Send submits draft");
  assert.equal(w.fixture.sends[0],"my updated note draft words");
  console.log("PASS Home, pending Cancel, out-of-order permissions, editable Finish and explicit Send");

  const denied=await start(); denied.reject(new w.DOMException("permission","NotAllowedError"));
  await idle();
  const canceled=await ready(await start());
  await click("Cancel dictation"); await idle();
  assert.equal(canceled.track.numStops,1);
  await tick();
  assert.equal(w.fixture.uploads.length,1,"Cancel while recording never uploads");

  const ended=await ready(await start());
  ended.track.dispatchEvent(new w.Event("ended")); await idle();
  assert.equal(ended.track.numStops,1);
  assert.equal(w.fixture.uploads.length,1);
  stopDelay=45;
  const finishing=await ready(await start());
  await click("Finish dictation");
  await until(()=>/Finishing/.test(status()),"finishing");
  await click("Cancel dictation"); await idle();
  await new Promise(ok=>setTimeout(ok,60));
  assert.equal(finishing.track.numStops,1);
  assert.equal(w.fixture.uploads.length,1,"Cancel during recorder finalization never uploads");
  stopDelay=0;
  const savedDraft="keep this";
  await fill(savedDraft);
  mime="audio/mp4;codecs=mp4a.40.2";
  await ready(await start()); await click("Finish dictation");
  await until(()=>w.fixture.uploads.length===2,"M4A upload");
  assert.equal(w.fixture.uploads[1].clip.name,"recording.m4a");
  assert.equal(w.fixture.uploads[1].clip.type,"audio/m4a");
  w.fixture.uploads[1].resolve({error:new Error("provider unavailable")});
  await idle(); assert.equal(field().value,savedDraft);
  console.log("PASS denial, mic disconnect, cancellation before and after Finish, correct M4A and provider failure draft retention");

  mime="audio/webm;codecs=opus";
  await ready(await start()); await click("Finish dictation");
  await until(()=>w.fixture.uploads.length===3,"pending later reply");
  await click("Thread B");
  assert.equal(w.fixture.uploads[2].signal.aborted,true);
  w.fixture.uploads[2].resolve({data:{text:"stale thread words"}});
  await idle(); assert.doesNotMatch(field().value,/stale/);

  const pendingHide=await start();
  visibility="hidden";d.dispatchEvent(new w.Event("visibilitychange"));
  const afterHidden=stream();pendingHide.resolve(afterHidden);await idle();
  await until(()=>afterHidden.track.numStops===1,"hidden releases late stream");
  visibility="visible";d.dispatchEvent(new w.Event("visibilitychange"));
  await ready(await start()); await click("Finish dictation");
  await until(()=>w.fixture.uploads.length===4,"pending sign-out reply");
  w.fixture.user=null;await w.mount("home");
  await until(()=>button("Start dictation")?.disabled,"sign-out disables mic");
  assert.equal(w.fixture.uploads[3].signal.aborted,true);
  w.fixture.uploads[3].resolve({data:{text:"stale signed-out words"}});
  await tick(); assert.doesNotMatch(field().value,/stale/);
  w.fixture.user={id:"synthetic-user"};await w.mount("workspace");
  await until(()=>button("Visual"),"Workspace mounted");
  const workspaceStream=await ready(await start());
  await click("Visual");
  await until(()=>workspaceStream.track.numStops===1,"hidden Workspace panel stops owned mic");
  assert.equal(w.fixture.uploads.length,4);
  await click("Create");
  const unmountStream=await ready(await start());
  await w.mount("none");
  await until(()=>unmountStream.track.numStops===1,"unmount stops owned mic");

  await w.mount("chat"); await until(()=>button("Start dictation"),"new Chat");
  const count=requests.length;
  w.MediaRecorder=undefined; await click("Start dictation"); await idle();
  assert.equal(requests.length,count,"unsupported does not ask browser for mic");
  assert.deepEqual(errors,[]);
  console.log("PASS thread switch, hidden document, sign-out, hidden Workspace, unmount, unsupported browser");
} finally {
  await w.mount("none");
  await tick();
  w.close();
}
