'use strict';
/* Record a ~20s real gameplay demo of 魔鬼拼拼豆 via Chrome headless screencast + CDP input.
   Output: dist/taptap-h5/store/gameplay-frames/*.jpg and timestamps -> encoded by ffmpeg. */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const OUT = path.join(ROOT, 'dist', 'taptap-h5', 'store', 'gameplay-frames');
const PORT = 9500 + Math.floor(Math.random() * 400);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function main() {
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pindou-rec-'));
  const chrome = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run',
    '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    '--remote-debugging-port=' + PORT,
    '--user-data-dir=' + profile,
    '--window-size=390,844',
    'about:blank'
  ], { stdio: 'ignore' });

  let target;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
      const list = await r.json();
      target = list.find(x => x.type === 'page' && x.webSocketDebuggerUrl);
      if (target) break;
    } catch (e) {}
    await sleep(150);
  }
  if (!target) throw new Error('CDP target not ready');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let nextId = 0;
  const pendingCalls = new Map();
  const frames = [];
  let recording = false;
  let t0 = 0;

  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pendingCalls.has(msg.id)) {
      const { resolve, reject } = pendingCalls.get(msg.id);
      pendingCalls.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
      return;
    }
    if (msg.method === 'Page.screencastFrame') {
      const { data, sessionId, metadata } = msg.params;
      if (recording) {
        const idx = frames.length;
        const file = path.join(OUT, 'f' + String(idx).padStart(5, '0') + '.jpg');
        fs.writeFileSync(file, Buffer.from(data, 'base64'));
        frames.push({ file, t: Date.now() - t0 });
      }
      send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    }
  };

  function send(method, params) {
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      pendingCalls.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails));
    return r.result && r.result.value;
  }
  async function mouse(type, x, y, buttons, button) {
    await send('Input.dispatchMouseEvent', {
      type, x, y, button: button || 'left', buttons: buttons === undefined ? 1 : buttons, clickCount: 1,
      pointerType: 'mouse'
    });
  }
  async function tap(x, y) {
    await mouse('mousePressed', x, y, 1, 'left');
    await sleep(70);
    await mouse('mouseReleased', x, y, 0, 'left');
  }
  async function swipe(points) {
    await mouse('mousePressed', points[0].x, points[0].y, 1, 'left');
    await sleep(60);
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      const steps = 6;
      for (let s = 1; s <= steps; s++) {
        const x = a.x + (b.x - a.x) * s / steps;
        const y = a.y + (b.y - a.y) * s / steps;
        await mouse('mouseMoved', x, y, 1, 'none');
        await sleep(24);
      }
    }
    await sleep(60);
    await mouse('mouseReleased', points[points.length - 1].x, points[points.length - 1].y, 0, 'left');
  }
  async function longPress(x, y, ms) {
    await mouse('mousePressed', x, y, 1, 'left');
    await sleep(ms);
    await mouse('mouseReleased', x, y, 0, 'left');
  }
  async function selectColor(key) {
    await evaluate(`(() => { const b = document.querySelector('#paletteRow .swatch[data-color="${key}"]'); if (b) b.click(); return !!b; })()`);
    await sleep(260);
  }
  async function getPending() {
    return await evaluate(`(() => {
      const S = __pl.state(); const r = document.querySelector('#board').getBoundingClientRect(); const out = [];
      for (const i of S.pendingList) {
        if (S.cells[i].st !== 2) continue;
        const p = __pl.cellToScreen(i); const x = r.left + p.x, y = r.top + p.y;
        if (x > r.left + 16 && x < r.right - 16 && y > r.top + 16 && y < r.bottom - 16) {
          out.push({ i, x, y, color: S.target[i], c: i % S.cols, r: Math.floor(i / S.cols) });
        }
      }
      return out;
    })()`);
  }
  async function getRegions() {
    return await evaluate(`(() => {
      const S = __pl.state(); const r = document.querySelector('#board').getBoundingClientRect(); const out = [];
      for (const i of S.pendingList) {
        if (S.cells[i].st !== 2) continue;
        const col = S.target[i];
        const p = __pl.cellToScreen(i); const x = r.left + p.x, y = r.top + p.y;
        if (x < r.left + 16 || x > r.right - 16 || y < r.top + 16 || y > r.bottom - 16) continue;
        const n = __pl.rules.connected(S, i, col).length;
        out.push({ i, x, y, color: col, n });
      }
      return out;
    })()`);
  }
  function pickTapForColor(pending, color) {
    const arr = pending.filter(p => p.color === color);
    return arr.length ? arr[Math.floor(arr.length / 2)] : null;
  }
  function pickSwipe(pending, color) {
    const arr = pending.filter(p => p.color === color);
    const key = p => p.r + ',' + p.c;
    const map = new Map(arr.map(p => [key(p), p]));
    for (const a of arr) {
      const chain = [a];
      let cur = a;
      for (let step = 0; step < 3; step++) {
        const nxt = map.get(cur.r + ',' + (cur.c + 1)) || map.get((cur.r + 1) + ',' + cur.c);
        if (!nxt) break;
        chain.push(nxt); cur = nxt;
      }
      if (chain.length >= 3) return chain.sort((p, q) => p.r === q.r ? p.c - q.c : p.r - q.r);
    }
    return null;
  }

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await send('Page.navigate', { url: 'file:///' + path.join(ROOT, 'index.html').replace(/\\/g, '/') + '?coach=seen' });
  for (let i = 0; i < 100; i++) {
    try {
      const ready = await evaluate('!!(window.__pl && window.__pl.state() && window.__pl.state().total > 0)');
      if (ready) break;
    } catch (e) {}
    await sleep(150);
  }
  await sleep(900);
  t0 = Date.now();
  recording = true;
  await send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: 780, maxHeight: 1688, everyNthFrame: 1 });

  // Timeline (~21s): show main -> select color -> tap -> tap -> swipe -> long press region -> select -> swipe -> taps -> long press -> tap -> show final.
  await sleep(1700);
  let colors = (await getPending()).reduce((m, p) => (m[p.color] = (m[p.color] || 0) + 1, m), {});
  let order = Object.keys(colors).sort((a, b) => colors[b] - colors[a]);
  let c1 = order[0];
  await selectColor(c1);
  await sleep(400);
  let p1 = pickTapForColor(await getPending(), c1);
  if (p1) { await tap(p1.x, p1.y); await sleep(650); }
  let p1b = pickTapForColor(await getPending(), c1);
  if (p1b) { await tap(p1b.x, p1b.y); await sleep(700); }

  // swipe: find a color with a 3+ horizontal/vertical chain
  let pending = await getPending();
  let swipeColor = null, chain = null;
  for (const col of order) { const ch = pickSwipe(pending, col); if (ch) { swipeColor = col; chain = ch; break; } }
  if (chain) {
    await selectColor(swipeColor);
    await sleep(350);
    await swipe(chain);
    await sleep(1300);
  }

  // long press region (largest region visible)
  let regions = await getRegions();
  regions.sort((a, b) => b.n - a.n);
  if (regions[0]) {
    await selectColor(regions[0].color);
    await sleep(450);
    await longPress(regions[0].x, regions[0].y, 700);
    await sleep(1800);
  }

  // another color: swipe or tap
  pending = await getPending();
  let c2 = pending.length ? pending[Math.floor(pending.length / 2)].color : c1;
  let p2 = pickTapForColor(pending, c2);
  if (p2) {
    await selectColor(c2);
    await sleep(350);
    await tap(p2.x, p2.y); await sleep(600);
    let p2b = pickTapForColor(await getPending(), c2);
    if (p2b) { await tap(p2b.x, p2b.y); await sleep(650); }
    let p2c = pickTapForColor(await getPending(), c2);
    if (p2c) { await tap(p2c.x, p2c.y); await sleep(700); }
  }

  // second long press on a different color if available
  regions = await getRegions();
  regions.sort((a, b) => b.n - a.n);
  let r2 = regions.find(r => r.color !== (regions[0] && regions[0].color)) || regions[0];
  if (r2 && r2.n >= 3) {
    await selectColor(r2.color);
    await sleep(400);
    await longPress(r2.x, r2.y, 700);
    await sleep(1700);
  }

  // swipe once more
  pending = await getPending();
  chain = null;
  for (const col of order) { const ch = pickSwipe(pending, col); if (ch) { swipeColor = col; chain = ch; break; } }
  if (chain) {
    await selectColor(swipeColor);
    await sleep(300);
    await swipe(chain);
    await sleep(1200);
  }

  // fill some remaining time with a couple of taps on visible cells
  for (let k = 0; k < 3; k++) {
    pending = await getPending();
    if (!pending.length) break;
    const p = pending[Math.floor((pending.length - 1) / 2)];
    await tap(p.x, p.y);
    await sleep(600);
  }

  // hold ~21s total
  const elapsed = Date.now() - t0;
  if (elapsed < 21000) await sleep(21000 - elapsed);

  recording = false;
  await send('Page.stopScreencast');
  try { await send('Browser.close'); } catch (e) {}
  try { chrome.kill(); } catch (e) {}
  // write manifest: frame order and durations
  const meta = { frames: frames.map(f => ({ file: path.basename(f.file), t: f.t })), durationMs: Date.now() - t0 };
  fs.writeFileSync(path.join(OUT, 'frames.json'), JSON.stringify(meta));
  // concat demuxer list for variable frame durations
  let lines = '';
  for (let i = 0; i < frames.length; i++) {
    const nextT = i + 1 < frames.length ? frames[i + 1].t : meta.durationMs;
    const dur = Math.max(0.02, (nextT - frames[i].t) / 1000);
    lines += `file '${frames[i].file.replace(/\\/g, '/')}'\nduration ${dur.toFixed(3)}\n`;
  }
  if (frames.length) lines += `file '${frames[frames.length - 1].file.replace(/\\/g, '/')}'\n`;
  fs.writeFileSync(path.join(OUT, 'list.txt'), lines);
  console.log('frames:', frames.length, 'durationMs:', meta.durationMs);
  process.exit(0);
}
main().catch(err => { console.error(err); process.exit(1); });
