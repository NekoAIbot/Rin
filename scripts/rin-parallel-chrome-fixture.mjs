/* Disposable CI fixture only: no real sites, credentials or public debug port. */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const check = (ok, message) => { if (!ok) throw new Error(message); };
const page = `<!doctype html><meta charset="utf-8">
<title>Rin dummy handoff test</title>
<style>body{background:#101521;color:#f1eadf;font:24px system-ui;padding:58px}
small,p{color:#cadad9}main{margin-top:40px;padding:32px;border:1px solid #55716d;border-radius:24px;max-width:700px}
input,button{font:inherit;padding:10px;border-radius:8px}input{width:52%}h1{font-size:36px}</style>
<small>RIN / BROWSER FIXTURE • NO REAL ACCOUNT</small>
<main><h1 id="state">Before private takeover</h1>
<form id="form" autocomplete="off"><label for="code">Dummy credential</label>
<input id="code" type="password" autocomplete="off"><button>Continue</button></form>
<p id="help">No personal data is used in this test.</p></main>
<script>form.addEventListener('submit',e=>{
e.preventDefault();code.value='';form.remove();state.textContent='Back in the same browser tab';
help.textContent='Dummy sign-in completed. No credential is visible.';});</script>`;

async function main() {
  check(process.env.GITHUB_ACTIONS === 'true' &&
        process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.getuid() !== 0,
        'Requires the disposable non-root CI runner.');
  const browser = '/usr/bin/google-chrome';
  await access(browser);
  const dir = await mkdtemp(path.join(os.tmpdir(),'rin-dummy-chrome-'));
  const child = spawn(browser, [
    '--headless','--disable-gpu','--disable-background-networking','--disable-sync',
    '--disable-extensions','--no-first-run','--no-default-browser-check','--window-size=1024,640',
    '--remote-debugging-pipe',`--user-data-dir=${path.join(dir,'profile')}`,
  ], {
    cwd:dir,env:{HOME:dir,PATH:'/usr/bin:/bin',LANG:'C.UTF-8'},
    stdio:['ignore','ignore','ignore','pipe','pipe'],
  });
  const childDone = new Promise(resolve=>{
    child.once('close',resolve);
    child.once('error',resolve);
  });
  const pending = new Map();
  childDone.then(()=>{for (const resolve of pending.values()) resolve({failure:'Chrome exited'});});
  let buffer=Buffer.alloc(0), counter=0;
  child.stdio[3].on('error',()=>{});
  child.stdio[4].on('error',()=>{});
  child.stdio[4].on('data', bytes=>{
    buffer=Buffer.concat([buffer,bytes]);
    if (buffer.length > 8_000_000) { child.kill(); return; }
    let split;
    while ((split=buffer.indexOf(0)) >= 0) {
      let msg;
      try { msg=JSON.parse(buffer.subarray(0,split)); } catch { child.kill(); return; }
      buffer=buffer.subarray(split+1);
      const resolve=pending.get(msg.id);
      if (resolve) resolve(msg);
    }
  });
  async function send(method, params={}, sessionId, limitMs=4000) {
    const id=++counter;
    const timeout=setTimeout(()=>pending.get(id)?.({failure:'no protocol response'}),limitMs);
    try {
      const msg=await new Promise(resolve=>{
        pending.set(id,resolve);
        child.stdio[3].write(JSON.stringify({id,method,params,sessionId})+'\0');
      });
      check(!msg.failure,method+': '+msg.failure);
      check(!msg.error,method+': Chrome rejected the command');
      return msg.result;
    } finally { pending.delete(id);clearTimeout(timeout); }
  }
  try {
    await send('Browser.getVersion',{},undefined,15000);
    async function job() {
      const {browserContextId}=await send('Target.createBrowserContext',{disposeOnDetach:true});
      return {browserContextId,mode:'agent',revision:1,tabs:new Map()};
    }
    const [a,b]=await Promise.all([job(),job()]);
    check(a.browserContextId!==b.browserContextId,'Shared context.');
    const url='https://rin-fixture.invalid/';
    await send('Storage.setCookies',{browserContextId:a.browserContextId,cookies:[{name:'fixtureA',value:'a-only',url}]});
    const cookies=async j=>(await send('Storage.getCookies',{browserContextId:j.browserContextId})).cookies;
    check((await cookies(a)).some(c=>c.name==='fixtureA')&&!(await cookies(b)).some(c=>c.name==='fixtureA'),
      'Browser storage is not separate.');
    async function tab(j,label,privateForm=false) {
      const {targetId}=await send('Target.createTarget',{url:'about:blank',browserContextId:j.browserContextId});
      const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
      const call=(method,params={})=>send(method,params,sessionId);
      const value=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result?.value;
      await call('Page.enable');
      const {frameTree}=await call('Page.getFrameTree');
      const html=privateForm?page.replace('Before private takeover',label):
        '<!doctype html><meta charset="utf-8"><style>body{background:#101521;color:#f1eadf;font:25px system-ui;padding:60px}main{border:1px solid #55716d;border-radius:22px;padding:34px}</style><p>RIN / PARALLEL TEST • SYNTHETIC DATA</p><main><h1>'+label+'</h1><p id="progress">Opened</p></main>';
      await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html});
      check((await send('Target.getTargetInfo',{targetId})).targetInfo.browserContextId===j.browserContextId,
        'Wrong tab context.');
      j.tabs.set(targetId,{call,value,captures:0});
      return {targetId,call,value};
    }
    const [a1,a2,b1]=await Promise.all([tab(a,'Job A · Tab 1',true),tab(a,'Job A · Tab 2'),tab(b,'Job B · Tab 1')]);
    async function observe(j,id,revision,op) {
      const t=j.tabs.get(id);
      if(!t||j.mode!=='agent'||j.revision!==revision) return null;
      if(op==='text') return t.value('document.body.innerText');
      if(op==='image') {
        t.captures++;
        return (await t.call('Page.captureScreenshot',{format:'png'})).data;
      }
      return null;
    }
    check(await observe(b,a1.targetId,1,'text')===null,'Unrelated tab accessible.');
    check((await observe(a,a2.targetId,1,'text'))?.includes('Job A · Tab 2'),'Second tab unavailable.');
    a.mode='human';a.revision++;
    const dummy='test-'+randomBytes(12).toString('hex');
    await a1.value("document.querySelector('#code').focus()");
    await a1.call('Input.insertText',{text:dummy});
    check(await a1.value("document.querySelector('#code').value.length")===dummy.length,'Dummy field not populated.');
    const blocked=[a1,a2].flatMap(t=>['text','image'].map(op=>observe(a,t.targetId,1,op)));
    const bProgress=async()=>{
      const next=await b1.value("document.querySelector('#progress').textContent='Completed while Job A was private'");
      check(next==='Completed while Job A was private','Job B stalled.');
      return observe(b,b1.targetId,1,'image');
    };
    const [denials,bShot]=await Promise.all([Promise.all(blocked),bProgress()]);
    check(denials.every(v=>v===null)&&[...a.tabs.values()].every(t=>t.captures===0),'Job A was observable.');
    check(typeof bShot==='string','Job B screenshot missing.');
    check(await a1.value("document.querySelector('#code').value.length")===dummy.length,'Job A did not stay private.');
    await a1.value("document.querySelector('#form').requestSubmit()");
    check(await a1.value("!document.querySelector('#code')"),'Dummy field not cleared.');
    a.mode='agent';a.revision++;
    check(await observe(a,a1.targetId,1,'text')===null,'Old grant still works.');
    const text=await observe(a,a1.targetId,a.revision,'text');
    check(text?.includes('Back in the same browser tab')&&!text.includes(dummy),'Wrong post-return state.');
    const aShot=await observe(a,a1.targetId,a.revision,'image');
    const a2Shot=await observe(a,a2.targetId,a.revision,'image');
    if(process.env.RUNNER_TEMP) {
      const out=path.join(process.env.RUNNER_TEMP,'rin-parallel-proof');
      await mkdir(out);
      for(const [n,data] of [['01-job-b-during.png',bShot],['02-job-a-returned.png',aShot],['03-job-a-second-tab.png',a2Shot]]) {
        await writeFile(path.join(out,n),Buffer.from(data,'base64'));
      }
    }
    await Promise.all([a,b].map(j=>send('Target.disposeBrowserContext',{browserContextId:j.browserContextId})));
    console.log('PASS: two real Chrome contexts, three tabs, separate cookies, one job continued while the other was private.');
    console.log('Fixture only: no human remote viewer, durable job integration, live Telegram, or personal credentials.');
  } finally {
    child.kill();
    await childDone;
    await rm(dir,{recursive:true,force:true});
  }
}

await main().catch(error=>{
  console.error(String(error.message));
  process.exitCode=1;
});
