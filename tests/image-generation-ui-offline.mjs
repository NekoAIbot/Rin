import assert from "node:assert/strict";
import { build } from "esbuild";
import { createRequire } from "node:module";
import { resolve } from "node:path";
const require = createRequire(import.meta.url);
const { JSDOM, VirtualConsole } = require(process.env.RIN_TEST_DOM_MODULE || "jsdom");
const bundle=await build({
 stdin:{loader:"tsx",resolveDir:process.cwd(),contents:`
   import {createRoot} from "react-dom/client";
   import {Multimodal} from "@/components/Multimodal";
   createRoot(document.getElementById("root")).render(<Multimodal/>);
 `},
 bundle:true,write:false,format:"iife",platform:"browser",jsx:"automatic",
 plugins:[{name:"mock-edge",setup(b){
   b.onResolve({filter:/^@\//},args=>args.path==="@/integrations/supabase/client"
     ? {path:"client",namespace:"fixture"}
     : b.resolve(resolve("src",args.path.slice(2)),{resolveDir:process.cwd(),kind:args.kind}));
   b.onLoad({filter:/.*/,namespace:"fixture"},()=>({contents:`
     export const supabase={functions:{invoke:(...args)=>globalThis.invoke(...args)}};
   `}));
 }}],
});
const errors=[],external=[];
const virtualConsole=new VirtualConsole();
virtualConsole.on("jsdomError",err=>errors.push(err.message));
const dom=new JSDOM('<div id="root"></div>',{runScripts:"outside-only",url:"https://rin-test.invalid",pretendToBeVisual:true,virtualConsole});
const w=dom.window,d=w.document;
w.Response=Response;
w.fetch=url=>{external.push(url);throw Error("Unexpected fetch")};
const PNG="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aUvkAAAAASUVORK5CYII=";
let release;
const calls=[];
w.invoke=(name,opts)=>{ calls.push({name,opts});return new Promise(resolve=>release=resolve); };
const tick=()=>new Promise(ok=>setTimeout(ok,10));
const until=async(predicate,label)=>{for(let i=0;i<100;i++){if(predicate())return; await tick();}throw Error("Timed out: "+label);};
const button=label=>[...d.querySelectorAll("button")].find(b=>b.textContent.trim()===label);
const image=()=>d.querySelector('img[alt="Generated image"]');
const alert=()=>d.querySelector('[role="alert"]')?.textContent;
try {
 w.eval(bundle.outputFiles[0].text);
 await until(()=>button("Generate Images"),"visual generation tab");
 button("Generate Images").dispatchEvent(new w.MouseEvent("mousedown",{bubbles:true,button:0}));
 await until(()=>d.querySelector("#description"),"generation panel");
 const text=d.querySelector("#description");
 assert.equal(button("Generate Image").disabled,true);
 Object.getOwnPropertyDescriptor(w.HTMLTextAreaElement.prototype,"value").set.call(text,"a fixture image");
 text.dispatchEvent(new w.Event("input",{bubbles:true}));
 await until(()=>!button("Generate Image")?.disabled,"valid prompt");
 const start=button("Generate Image");start.click();start.click();
 assert.equal(calls.length,1);
 assert.equal(calls[0].name,"multimodal");
 assert.equal(calls[0].opts.body.action,"generate");
 assert.equal(calls[0].opts.body.prompt,"a fixture image");
 release({error:{context:Response.json({code:"generation_unconfigured"},{status:503})}});
 await until(()=>alert()?.includes("isn’t connected"),"no configured image worker");
 assert.equal(image(),null);assert.equal(text.value,"a fixture image");
 button("Generate Image").click();
 release({data:{image_url:"https://untrusted.invalid/result.png"}});
 await until(()=>alert()?.includes("usable PNG"),"untrusted output rejected");
 assert.equal(image(),null);
 button("Generate Image").click();
 release({data:{image_url:"data:image/png;base64,"+PNG}});
 await until(image,"generated PNG displayed");
 assert.match(image().src,/^data:image\/png;base64,/);
 assert.ok(button("Save Image"));
 button("Generate Image").click();
 await until(()=>!image(),"old image clears during new generation");
 release({error:{context:Response.json({code:"generation_busy"},{status:503})}});
 await until(()=>alert()?.includes("busy"),"busy message");
 assert.equal(image(),null);assert.equal(calls.length,4);
 assert.deepEqual(external,[]);assert.deepEqual(errors,[]);
 console.log("Offline image generation UI passed: real Visual panel, single dispatch, safe missing-worker and busy states, PNG display/save and no stale result.");
} finally { w.close(); }
