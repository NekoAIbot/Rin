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
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    const {sessionId}=await send('Target.attachToTarget',{targetId,flatten:true});
    const call=(method,params={})=>send(method,params,sessionId);
    const value=async expression=>(await call('Runtime.evaluate',{expression,returnByValue:true})).result?.value;
    await call('Page.enable');
    const {frameTree}=await call('Page.getFrameTree');
    await call('Page.setDocumentContent',{frameId:frameTree.frame.id,html:page});
    check(await value("document.title")==='Rin dummy handoff test','Fixture did not load.');
    let mode='agent', revision=1, captures=0;
    const observe=async (grant,command)=>{
      if(mode!=='agent'||revision!==grant||!['text','image'].includes(command)) return null;
      if(command==='text') return value('document.body.innerText');
      captures++;
      return (await call('Page.captureScreenshot',{format:'png'})).data;
    };
    const before=await observe(1,'image');
    check(typeof before==='string','Missing pre-takeover screenshot.');
    mode='human'; revision++;
    const synthetic='test-'+randomBytes(12).toString('hex');
    await value("document.querySelector('#code').focus()");
    await call('Input.insertText',{text:synthetic});
    check(await value("document.querySelector('#code').value.length")===synthetic.length,
          'Dummy field was not populated.');
    for (const kind of ['text','image','logs','cookie','recording']) {
      check(await observe(1,kind)===null && await observe(2,kind)===null,'Observation allowed during manual input.');
    }
    check(captures===1,'Capture attempted during private input.');
    await value("document.querySelector('#form').requestSubmit()");
    check(await value("!document.querySelector('#code')"),'Sensitive form still present.');
    mode='agent'; revision++;
    const tab=await send('Target.getTargetInfo',{targetId});
    check(tab.targetInfo.targetId===targetId,'Unexpected tab.');
    const afterText=await observe(3,'text');
    check(typeof afterText==='string' && afterText.includes('Back in the same browser tab') && !afterText.includes(synthetic),
          'Wrong post-handoff view.');
    check(await observe(1,'text')===null,'Stale observer resumed.');
    const after=await observe(3,'image');
    check(typeof after==='string' && captures===2,'Expected only before/after screenshots.');
    if (process.env.RUNNER_TEMP) {
      const output=path.join(process.env.RUNNER_TEMP,'rin-dummy-chrome-proof');
      await mkdir(output);
      await writeFile(path.join(output,'01-before.png'),Buffer.from(before,'base64'));
      await writeFile(path.join(output,'02-after.png'),Buffer.from(after,'base64'));
    }
    console.log('PASS: real Chrome fixture; test observer blocked while dummy field held input, then same tab resumed.');
    console.log('This is not a human remote viewer, vendor recording test, or live Rin deployment.');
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
