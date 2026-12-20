'use strict';
/* Local Chrome CDP screenshot/overflow checker for release-preview.html (not a real phone). */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const HTML = path.join(ROOT, 'artwork', 'ip50-highres', 'release-preview.html');
const OUT = path.join(ROOT, 'artwork', 'ip50-highres', 'delivery-screenshots');
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const PORT = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'preview-cdp-'));

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }
async function getTarget(){
  for (let i=0;i<80;i++){
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      const page = list.find(x => x.type === 'page');
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch(e){}
    await sleep(150);
  }
  throw new Error('CDP target not ready');
}
function connect(url){
  return new Promise((resolve,reject)=>{
    const ws = new WebSocket(url);
    let id = 0; const pending = new Map(); const events = [];
    ws.onopen = () => resolve({
      send(method, params){
        return new Promise((res,rej)=>{
          const mid = ++id; pending.set(mid,{res,rej});
          ws.send(JSON.stringify({id:mid, method, params:params||{}}));
        });
      },
      waitEvent(name, timeout=15000){
        return new Promise((res,rej)=>{
          const start = Date.now();
          const timer = setInterval(()=>{
            const idx = events.findIndex(e=>e.method===name);
            if (idx>=0){ clearInterval(timer); res(events.splice(idx,1)[0]); }
            else if (Date.now()-start>timeout){ clearInterval(timer); rej(new Error('timeout '+name)); }
          }, 50);
        });
      },
      close(){ ws.close(); }
    });
    ws.onerror = reject;
    ws.onmessage = ev => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)){
        const p = pending.get(msg.id); pending.delete(msg.id);
        if (msg.error) p.rej(new Error(JSON.stringify(msg.error))); else p.res(msg.result);
      } else if (msg.method) events.push(msg);
    };
  });
}
async function main(){
  fs.mkdirSync(OUT, {recursive:true});
  const proc = spawn(CHROME, ['--headless=new','--disable-gpu','--no-first-run','--disable-extensions',
    '--disable-background-networking','--hide-scrollbars',`--remote-debugging-port=${PORT}`,
    `--user-data-dir=${profile}`,'about:blank'], {stdio:'ignore'});
  try {
    const wsUrl = await getTarget();
    const cdp = await connect(wsUrl);
    await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
    const fileUrl = 'file:///' + HTML.replace(/\\/g,'/');
    const shots = [
      ['09-feitian-current-390x844.png', 9, 'tabs', 'current', false, 390, 844],
      ['07-taotie-colorfix-390x844.png', 7, 'tabs', 'current', false, 390, 844],
      ['04-baize-eye-390x844.png', 4, 'tabs', 'current', false, 390, 844],
      ['30-nianhua-eyes-390x844.png', 30, 'tabs', 'current', false, 390, 844],
      ['09-feitian-zoom-390x844.png', 9, 'tabs', 'current', true, 390, 844],
      ['07-taotie-side-390x844.png', 7, 'side', 'current', false, 390, 844],
      ['26-kuafu-final-390x844.png', 26, 'tabs', 'current', false, 390, 844],
    ];
    const results = [];
    for (const [name, sid, mode, view, zoom, w, h] of shots){
      await cdp.send('Emulation.setDeviceMetricsOverride', {width:w, height:h, deviceScaleFactor:1, mobile:true});
      await cdp.send('Page.navigate', {url:`${fileUrl}?id=${sid}&mode=${mode}&view=${view}${zoom?'&zoom=1':''}`});
      await sleep(1400);
      const metrics = await cdp.send('Runtime.evaluate', {expression:`(()=>{const d=document.getElementById('debugMetrics');return d?d.textContent:''})()`, returnByValue:true});
      const shot = await cdp.send('Page.captureScreenshot', {format:'png', captureBeyondViewport:false});
      const out = path.join(OUT, name);
      fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
      results.push({name, file:path.relative(ROOT,out).replace(/\\/g,'/'), bytes:fs.statSync(out).size, metrics:metrics.result.value, url:`release-preview.html?id=${sid}&mode=${mode}&view=${view}${zoom?'&zoom=1':''}`});
    }
    const checks = [];
    for (const [w,h] of [[390,844],[320,568]]){
      for (const spec of [[9,'tabs',false],[9,'tabs',true],[7,'side',false]]){
        const [sid,mode,zoom] = spec;
        await cdp.send('Emulation.setDeviceMetricsOverride', {width:w, height:h, deviceScaleFactor:1, mobile:true});
        await cdp.send('Page.navigate', {url:`${fileUrl}?id=${sid}&mode=${mode}&view=current${zoom?'&zoom=1':''}`});
        await sleep(900);
        const m = await cdp.send('Runtime.evaluate', {expression:`(()=>{const d=document.getElementById('debugMetrics');return {debug:d?d.textContent:'',inner:window.innerWidth,docSW:document.documentElement.scrollWidth,bodySW:document.body.scrollWidth,client:document.documentElement.clientWidth}})()`, returnByValue:true});
        checks.push({viewport:`${w}x${h}`, sid, mode, zoom, ...m.result.value});
      }
    }
    const outJson = path.join(OUT, '_cdp-result.json');
    fs.writeFileSync(outJson, JSON.stringify({results, checks}, null, 2));
    console.log(JSON.stringify({results, checks}, null, 2));
    cdp.close();
  } finally {
    try { proc.kill(); } catch(e){}
    setTimeout(()=>{ try { fs.rmSync(profile,{recursive:true,force:true}); } catch(e){} }, 800);
  }
}
main().catch(e=>{ console.error(e); process.exit(1); });
