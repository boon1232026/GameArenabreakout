// Tencent captcha solver bridge — auto-solves the slider captcha in a real
// Chrome instance driven over the DevTools Protocol (no extra deps).
// Port of SliderAssistant's capture→solve→drag loop from the Bm auto bot.
// Falls back to manual solving in the same window if the solver can't
// classify the puzzle (e.g. image-grid challenges).
import http from 'node:http';
import { spawn, exec } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { decodePng } from './png.mjs';
import * as Solver from './slider_solver.mjs';
import * as Grid from './image_grid.mjs';

const APPID = '188901320';
const PORT = 8790;
const CDP_PORT = 9333;
const CHROME_CANDIDATES = {
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ],
  win32: [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.LOCALAPPDATA || 'C:\\Users\\Public', 'Google\\Chrome\\Application\\chrome.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft\\Edge\\Application\\msedge.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
  ],
  linux: ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'],
};
const CHROME = (() => {
  const cands = CHROME_CANDIDATES[process.platform] || CHROME_CANDIDATES.linux;
  for (const p of cands) {
    if (!p.includes('/') && !p.includes('\\')) return p; // ชื่อล้วน → ให้ PATH หาเอง
    try { if (fs.existsSync(p)) return p; } catch {}
  }
  return cands[0];
})();
const openUrl = (url) => {
  const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd);
};
const PROFILE = path.join(os.tmpdir(), 'ab-captcha-chrome');
const DBG = process.env.AB_CAPTCHA_DEBUG === '1';
const BOT_DIR = path.dirname(fileURLToPath(import.meta.url));
// browser ในตัวแอพ: binary Electron เดียวกับตัวแอพ (packaged) หรือ electron ใน
// node_modules (dev รัน repo เป็น appDir) → ขับ CDP ได้โดยไม่ต้องมี Chrome เลย
const SELF_BROWSER = (() => {
  const env = process.env.AB_APP_BIN;
  if (env && fs.existsSync(env)) return { bin: env, appDir: null };
  const bin = path.join(BOT_DIR, '..', 'node_modules', 'electron', 'dist',
    process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron.exe');
  return fs.existsSync(bin) ? { bin, appDir: path.join(BOT_DIR, '..') } : null;
})();

const PAGE = `<!doctype html><html lang="th"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{background:#24192e;color:#fff;font:16px/1.6 sans-serif;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh}
button{padding:12px 22px;border:3px solid #826895;border-radius:9px;background:#3e2e4d;color:#fff;font:700 16px sans-serif}
#status{color:#dedede;margin:14px 0;max-width:420px;text-align:center}
</style></head><body>
<button id="open" disabled>กำลังโหลด CAPTCHA…</button>
<div id="status">รอ Tencent captcha…</div>
<script>
let challenge, done=false;
function post(o){fetch('/ticket',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(o)});}
function callback(result){
  if(done)return;
  if(result.ret!==0){
    document.getElementById('status').textContent='ยกเลิก — เปิดใหม่อัตโนมัติ…';
    setTimeout(()=>{if(!done&&challenge)challenge.show();},800);return;}
  done=true;
  document.getElementById('status').textContent='ได้ ticket แล้ว กำลังส่งให้บอท…';
  post(result);
  setTimeout(()=>{document.getElementById('status').textContent='ส่งแล้ว ปิดหน้าต่างนี้ได้เลย';},400);
}
window.startCaptcha=()=>{try{challenge=new TencentCaptcha('${APPID}',callback,{userLanguage:'en'});challenge.show();
  document.getElementById('open').textContent='เปิด CAPTCHA อีกครั้ง';document.getElementById('open').disabled=false;}catch(e){
  document.getElementById('status').textContent='โหลด captcha ไม่ได้: '+e;}};
document.getElementById('open').onclick=()=>{if(challenge)challenge.show();else window.startCaptcha();};
const s=document.createElement('script');s.src='https://global.captcha.gtimg.com/TCaptcha-global.js';
s.onload=()=>window.startCaptcha();
s.onerror=()=>{document.getElementById('status').textContent='โหลด TCaptcha JS ไม่ได้';};
document.body.appendChild(s);

// ---- MobileNet image comparison (port of MobileNetImageComparison) ----
// lazily loads tfjs + tfjs-tflite, runs the bundled model on the 6 cell
// images, returns the index of the most-different cell.
let __model=null,__tfLoading=null;
function loadScript(src){return new Promise((res,rej)=>{const e=document.createElement('script');e.src=src;e.onload=res;e.onerror=()=>rej(new Error('load '+src));document.head.appendChild(e);});}
async function ensureModel(){
  if(__model)return __model;
  if(!__tfLoading)__tfLoading=(async()=>{
    await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
    await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs-tflite@0.0.1-alpha.9/dist/tf-tflite.min.js');
    __model=await tflite.loadTFLiteModel('/mobilenet_v3_small.tflite');
  })();
  await __tfLoading;return __model;
}
// cells: [{w,h,pixels:[argb...]}]; cells[0] = reference image when hasRef
// returns {refDists, meanDists} — caller picks by challenge type
window.__pickCell=async(cells,hasRef)=>{
  const model=await ensureModel();
  const feats=cells.map(c=>{
    const rgba=new Uint8ClampedArray(c.w*c.h*4);
    for(let i=0;i<c.w*c.h;i++){const p=c.pixels[i];rgba[i*4]=(p>>16)&255;rgba[i*4+1]=(p>>8)&255;rgba[i*4+2]=p&255;rgba[i*4+3]=255;}
    const cv=document.createElement('canvas');cv.width=c.w;cv.height=c.h;
    cv.getContext('2d').putImageData(new ImageData(rgba,c.w,c.h),0,0);
    const cv2=document.createElement('canvas');cv2.width=cv2.height=224;
    cv2.getContext('2d').drawImage(cv,0,0,224,224);
    const d=cv2.getContext('2d').getImageData(0,0,224,224).data;
    const f=new Float32Array(224*224*3);
    for(let i=0;i<224*224;i++){f[i*3]=d[i*4]/255;f[i*3+1]=d[i*4+1]/255;f[i*3+2]=d[i*4+2]/255;}
    return Array.from(model.predict(tf.tensor(f,[1,224,224,3])).dataSync());
  });
  const off=hasRef?1:0,n=feats.length-off;
  const cos=(x,y)=>{let dot=0,a=0,b=0;
    for(let k=0;k<x.length;k++){dot+=x[k]*y[k];a+=x[k]*x[k];b+=y[k]*y[k];}
    const dd=Math.sqrt(a)*Math.sqrt(b);
    return dd===0?0:Math.max(0,Math.min(2,1-dot/dd));};
  const dist=new Array(n).fill(0),refDists=hasRef?new Array(n):null;
  for(let i=0;i<n;i++){
    if(hasRef)refDists[i]=cos(feats[0],feats[i+off]);
    for(let j=i+1;j<n;j++){const d=cos(feats[i+off],feats[j+off]);dist[i]+=d;dist[j]+=d;}
  }
  let best=0;for(let i=1;i<n;i++)if(dist[i]>dist[best])best=i;
  let bestRef=0;if(refDists)for(let i=1;i<n;i++)if(refDists[i]<refDists[bestRef])bestRef=i;
  return {index:best,distances:dist,refIndex:bestRef,refDists};
};
</script></body></html>`;

let server = null;
let pending = null;
let chromeProc = null;

function dbg(...a) { if (DBG) console.log('[solver]', ...a); }

function ensureServer() {
  if (server) return;
  server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(PAGE);
    }
    if (req.method === 'GET' && req.url === '/mobilenet_v3_small.tflite') {
      try {
        const f = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'mobilenet_v3_small.tflite'));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        return res.end(f);
      } catch { res.writeHead(404); return res.end(); }
    }
    if (req.method === 'POST' && req.url === '/ticket') {
      let body = '';
      req.on('data', (c) => body += c);
      req.on('end', () => {
        try {
          const j = JSON.parse(body);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
          pending?.res?.(j);
          pending = null;
        } catch { res.writeHead(400); res.end(); }
      });
      return;
    }
    res.writeHead(404); res.end();
  });
  server.listen(PORT, '127.0.0.1');
  server.on('error', () => {}); // port may still be held briefly after closeCaptcha
}

// ---------- Chrome DevTools Protocol client ----------

class Cdp {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 0;
    this.waiters = new Map();
    this.ready = new Promise((res, rej) => {
      this.ws.onopen = res;
      this.ws.onerror = (e) => rej(new Error('CDP ws error'));
    });
    this.ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.waiters.has(m.id)) {
        const { res, rej } = this.waiters.get(m.id);
        this.waiters.delete(m.id);
        m.error ? rej(new Error(m.error.message)) : res(m.result);
      }
    };
  }
  async send(method, params = {}) {
    await this.ready;
    const id = ++this.nextId;
    return new Promise((res, rej) => {
      this.waiters.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  close() { try { this.ws.close(); } catch {} }
}

async function waitCdpTarget(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const list = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then(r => r.json());
      const t = list.find(t => t.type === 'page' && t.url.includes(`127.0.0.1:${PORT}`));
      if (t) return t.webSocketDebuggerUrl;
    } catch {}
    await new Promise(r => setTimeout(r, 400));
  }
  throw new Error('ไม่เจอ Chrome debug target');
}

async function launchChrome(url) {
  if (chromeProc && chromeProc.exitCode === null) return; // already up
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // ลูกที่ spawn เป็น Electron ต้องไม่โดนบังคับรันเป็น node
  if (SELF_BROWSER) {
    chromeProc = spawn(SELF_BROWSER.bin, [
      ...(SELF_BROWSER.appDir ? [SELF_BROWSER.appDir] : []),
      `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${PROFILE}`,
      '--no-first-run', '--no-default-browser-check',
      '--window-size=680,980',
      `--ab-captcha-url=${url}`,
    ], { stdio: 'ignore', env });
    return;
  }
  if ((CHROME.includes('/') || CHROME.includes('\\')) && !fs.existsSync(CHROME)) throw new Error(`ไม่พบ browser: ${CHROME} และไม่มี binary ของแอพให้ใช้`);
  chromeProc = spawn(CHROME, [
    `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${PROFILE}`,
    '--no-first-run', '--no-default-browser-check',
    '--window-size=680,980',
    url,
  ], { stdio: 'ignore', env });
}

// PNG buffer → ARGB int pixels (like Bitmap.getPixels)
function toArgb(pngBuf) {
  const { width, height, data, channels } = decodePng(pngBuf);
  const px = new Int32Array(width * height);
  const ch = channels;
  for (let i = 0; i < width * height; i++) {
    const o = i * ch;
    px[i] = 0xFF000000 | (data[o] << 16) | (data[o + 1] << 8) | data[o + 2];
  }
  return { px, w: width, h: height };
}

// ---------- solver loop ----------

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// find the captcha widget iframe target (it lives on a separate CDP target)
async function iframeWs() {
  try {
    const list = await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then(r => r.json());
    const t = list.find(t => t.type === 'iframe' && /captcha|turing|drag_ele/.test(t.url));
    return t?.webSocketDebuggerUrl || null;
  } catch { return null; }
}

const GRID_INFO = `(()=>{
  const wrap=document.getElementById('tcWrap');
  const op=document.getElementById('tcOperation');
  const bg=document.getElementById('slideBg');
  const btn=document.getElementById('verifyBtn');
  const ref=document.querySelector('#instruction img');
  const txt=document.getElementById('instructionText');
  if(!op||!bg)return null;
  const r=op.getBoundingClientRect();
  const url=(getComputedStyle(bg).backgroundImage.match(/url\\(["']?(.+?)["']?\\)/)||[])[1]||null;
  const br=btn?btn.getBoundingClientRect():null;
  return {cls:wrap?wrap.className:'',rect:{x:r.x,y:r.y,w:r.width,h:r.height},
    url, refUrl:ref?ref.src:null, text:txt?txt.textContent:null,
    btn:br?{x:br.x,y:br.y,w:br.width,h:br.height}:null};
})()`;

const PAGE_IFRAME_RECT = `(()=>{
  const f=[...document.querySelectorAll('iframe')].find(e=>/captcha|drag_ele|turing/.test(e.src));
  if(!f)return null; const r=f.getBoundingClientRect();
  return {x:r.x,y:r.y,w:r.width,h:r.height};
})()`;

// locate the widget's reload/refresh control: keyword match first, then the
// rightmost small icon in the bottom-left cluster (help sits leftmost)
const WIDGET_RELOAD = `(()=>{
  const vis=e=>{const s=getComputedStyle(e);const r=e.getBoundingClientRect();
    return r.width>6&&r.height>6&&s.visibility!=='hidden'&&+s.opacity>0.3;};
  const key=[...document.querySelectorAll('[id],[class],[aria-label],[title]')].filter(e=>{
    const t=((e.id||'')+' '+(typeof e.className==='string'?e.className:'')+' '+
      (e.getAttribute&&e.getAttribute('aria-label')||'')+' '+(e.title||''));
    return /reload|refresh|change/i.test(t)&&!/label|text|header/i.test(t)&&vis(e);});
  let el=key[0];
  if(!el){
    const icons=[...document.querySelectorAll('img,svg,button,a,i,div,span')].filter(e=>{
      if(!vis(e))return false; const r=e.getBoundingClientRect();
      const nm=((e.getAttribute&&e.getAttribute('aria-label')||'')+' '+(e.title||'')+' '+(e.textContent||'').slice(0,8));
      if(/help|\\\\?/i.test(nm))return false;
      return r.width<70&&r.height<70&&r.top>innerHeight*0.6&&r.left<innerWidth*0.45;});
    el=icons.sort((a,b)=>b.getBoundingClientRect().left-a.getBoundingClientRect().left)[0];
  }
  if(!el)return null;
  const r=el.getBoundingClientRect();
  return {x:r.x+r.width/2,y:r.y+r.height/2,id:el.id||'',cls:String(el.className||'')};
})()`;

// click the widget's reload control — iframe-doc px → page px like solveImageGrid
async function clickWidgetRefresh(cdp, icdp) {
  const cand = await icdp.send('Runtime.evaluate', { expression: WIDGET_RELOAD, returnByValue: true })
    .then(r => r.result.value).catch(() => null);
  if (!cand) return false;
  const fr = await cdp.send('Runtime.evaluate', { expression: PAGE_IFRAME_RECT, returnByValue: true })
    .then(r => r.result.value);
  if (!fr) return false;
  const iw = await icdp.send('Runtime.evaluate', { expression: 'innerWidth', returnByValue: true })
    .then(r => r.result.value).catch(() => null);
  const k = fr.w / (iw || fr.w);
  dbg('widget refresh at doc', cand.x.toFixed(0), cand.y.toFixed(0), cand.id, cand.cls);
  await tap(cdp, fr.x + cand.x * k, fr.y + cand.y * k);
  return true;
}

async function tap(cdp, x, y) {
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
  await sleep(90);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
}

// decode sprite ผ่าน <img>+canvas ในหน้า captcha (รับ jpeg/webp/png — ไม่ต้องใช้ sips)
async function fetchSpriteViaPage(cdp, url) {
  const buf = await fetchRaw(url);
  const mime = buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg'
    : buf.slice(0, 4).toString() === 'RIFF' ? 'image/webp' : 'image/jpeg';
  const r = await cdp.send('Runtime.evaluate', {
    expression: `(async()=>{const im=new Image();im.src='data:${mime};base64,${buf.toString('base64')}';await im.decode();
      const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;
      const x=c.getContext('2d');x.drawImage(im,0,0);const d=x.getImageData(0,0,c.width,c.height).data;
      const px=new Array(c.width*c.height);
      for(let i=0;i<px.length;i++)px[i]=-16777216|(d[i*4]<<16)|(d[i*4+1]<<8)|d[i*4+2];
      return {w:c.width,h:c.height,px};})()`,
    awaitPromise: true, returnByValue: true,
  });
  const v = r.result?.value;
  if (!v?.px?.length) throw new Error('decode sprite ใน browser ไม่สำเร็จ');
  return { px: Int32Array.from(v.px), w: v.w, h: v.h };
}

// fetch the puzzle sprite (usually JPEG) → decode to ARGB ints (browser canvas → sips fallback)
async function fetchSprite(url, cdp) {
  if (cdp) {
    try { return await fetchSpriteViaPage(cdp, url); } catch (e) { dbg('page decode fail', e.message); }
  }
  const buf = await fetchRaw(url);
  const tmp = path.join(os.tmpdir(), `ab-sprite-${Date.now()}`);
  fs.writeFileSync(tmp, buf);
  if (process.platform !== 'darwin') { fs.unlinkSync(tmp); throw new Error('decode sprite ไม่สำเร็จ'); }
  const { execSync } = await import('node:child_process');
  execSync(`sips -s format png "${tmp}" --out "${tmp}.png"`, { stdio: 'ignore' });
  const png = fs.readFileSync(`${tmp}.png`);
  fs.unlinkSync(tmp); fs.unlinkSync(`${tmp}.png`);
  return toArgb(png);
}

async function fetchRaw(url) {
  return Buffer.from(await fetch(url).then(r => r.arrayBuffer()));
}

// quick content fingerprint — the widget may reuse the same sprite URL for a
// refreshed puzzle, so dedupe on bytes, not URL
async function spriteHash(url) {
  const buf = await fetchRaw(url);
  const { createHash } = await import('node:crypto');
  return createHash('md5').update(buf).digest('hex').slice(0, 12);
}

// split a sprite into cells along the white gutters (crisp in the source image)
function segmentSprite(px, w, h) {
  const whiteish = n => ((n >> 16) & 255) >= 225 && ((n >> 8) & 255) >= 225 && (n & 255) >= 225;
  const colWhite = new Float32Array(w), rowWhite = new Float32Array(h);
  for (let x = 0; x < w; x++) { let c = 0; for (let y = 0; y < h; y++) if (whiteish(px[y * w + x])) c++; colWhite[x] = c / h; }
  for (let y = 0; y < h; y++) { let c = 0; for (let x = 0; x < w; x++) if (whiteish(px[y * w + x])) c++; rowWhite[y] = c / w; }
  const bands = (arr, lo) => {
    const out = []; let start = -1;
    for (let i = 0; i <= arr.length; i++) {
      // a real gutter is white across (almost) the whole sprite dimension;
      // image content columns rarely stay white across both rows/cols
      const solid = i < arr.length && arr[i] < 0.85;
      if (solid && start < 0) start = i;
      if (!solid && start >= 0) { if (i - start >= lo) out.push([start, i]); start = -1; }
    }
    return out;
  };
  const cols = bands(colWhite, 30), rowsB = bands(rowWhite, 30);
  if (cols.length !== 3 || rowsB.length !== 2) return null;
  const cells = [];
  for (const [rt, rb] of rowsB)
    for (const [cl, cr] of cols)
      cells.push({ left: cl, top: rt, right: cr, bottom: rb });
  return cells;
}

// solve the 3x2 "choose the most alike" grid using the raw sprite image
async function solveImageGrid(cdp, info, iframeRect, icdp) {
  const { px, w, h } = await fetchSprite(info.url, cdp);
  dbg(`sprite ${w}x${h}`);
  const cells = segmentSprite(px, w, h);
  if (!cells) { dbg('sprite segmentation failed'); return 'retry'; }
  const argb = cells.map(c => {
    const cw = c.right - c.left, ch = c.bottom - c.top;
    const pix = new Int32Array(cw * ch);
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++) pix[y * cw + x] = px[(c.top + y) * w + c.left + x];
    return { w: cw, h: ch, pixels: Array.from(pix) };
  });
  // desktop "choose the most alike" shows a reference image in the header —
  // pick the cell closest to it; without a ref fall back to BM's odd-one-out
  let hasRef = false;
  if (info.refUrl) {
    try {
      const ref = await fetchSprite(info.refUrl, cdp);
      argb.unshift({ w: ref.w, h: ref.h, pixels: Array.from(ref.px) });
      hasRef = true;
    } catch (e) { dbg('ref fetch fail', e.message); }
  }
  const r = await cdp.send('Runtime.evaluate', {
    expression: `window.__pickCell(${JSON.stringify(argb)},${hasRef})`,
    awaitPromise: true, returnByValue: true,
  });
  const v = r.result?.value;
  if (!v) { dbg('model fail', JSON.stringify(r).slice(0, 200)); return 'retry'; }
  const alike = hasRef && (!info.text || /alike|same|similar/i.test(info.text));
  const idx = alike ? v.refIndex : v.index;
  dbg('text=' + JSON.stringify(info.text), 'dist', v.distances.map(d => d.toFixed(3)).join(' '),
    v.refDists ? 'ref ' + v.refDists.map(d => d.toFixed(4)).join(' ') : '', '→ pick', idx, `(${alike ? 'alike' : 'odd'})`);
  const c = cells[idx];
  console.log(`[captcha] เลือกภาพที่ ${idx + 1} จาก 6`);
  // re-read rects right before tapping — the popup may still be animating
  const fresh = await icdp.send('Runtime.evaluate', {
    expression: `(()=>{const r=document.getElementById('tcOperation').getBoundingClientRect();
      const b=document.getElementById('verifyBtn')?.getBoundingClientRect();
      return {x:r.x,y:r.y,w:r.width,h:r.height,iw:innerWidth,
        btn:b?{x:b.x,y:b.y,w:b.width,h:b.height}:null};})()`,
    returnByValue: true,
  }).then(r => r.result.value).catch(() => null);
  const op = fresh || { ...info.rect, iw: info.rect.w };
  const fr2 = await cdp.send('Runtime.evaluate', { expression: PAGE_IFRAME_RECT, returnByValue: true })
    .then(r => r.result.value) || iframeRect;
  // the iframe document can be laid out wider than the iframe element
  // (OOPIF gets its own viewport) — map doc px → page px via width ratio
  const k = fr2.w / (fresh?.iw || op.w);
  const sx = op.w / w, sy = op.h / h;
  const cx = fr2.x + (op.x + (c.left + c.right) / 2 * sx) * k;
  const cy = fr2.y + (op.y + (c.top + c.bottom) / 2 * sy) * k;
  dbg('tap cell', idx, 'at', cx.toFixed(0), cy.toFixed(0),
    'op', JSON.stringify(op), 'fr', JSON.stringify(fr2));
  await tap(cdp, cx, cy);
  await sleep(500);
  if (DBG) {
    const sel = await icdp.send('Runtime.evaluate', {
      expression: `(()=>{const a=document.getElementById('tcImgArea');
        const els=[...a.querySelectorAll('*')].filter(e=>{
          const s=getComputedStyle(e);const r=e.getBoundingClientRect();
          return r.width>10&&r.width<60&&r.height>10&&r.height<60&&s.position!=='static'&&+s.opacity>0.3;
        }).map(e=>e.tagName+'#'+e.id+'."'+e.className+'"');
        return els.slice(0,8);})()`,
      returnByValue: true,
    }).then(r => r.result.value).catch(() => null);
    dbg('post-tap markers', JSON.stringify(sel));
  }
  // click OK inside the iframe via JS (more reliable than coords)
  const btn = (fresh && fresh.btn) || info.btn;
  if (btn) {
    const bx = fr2.x + (btn.x + btn.w / 2) * k;
    const by = fr2.y + (btn.y + btn.h / 2) * k;
    await tap(cdp, bx, by);
  } else {
    await icdp.send('Runtime.evaluate', { expression: `document.getElementById('verifyBtn')?.click()` });
  }
  console.log('[captcha] กด OK แล้ว รอผล…');
  await sleep(1800);
  try {
    const st = await icdp.send('Runtime.evaluate', {
      expression: `(()=>{const vis=e=>{if(!e)return false;const s=getComputedStyle(e);
          return s.visibility!=='hidden'&&+s.opacity>0.5&&e.offsetHeight>0;};
        const q=s=>document.querySelector(s);
        return {fail:vis(q('.tc-fail')),success:vis(q('.tc-success')),err:vis(q('.tc-error')),
          failTxt:q('#statusFail')?.textContent||'',errTxt:q('#statusError')?.textContent||''};})()`,
      returnByValue: true,
    }).then(r => r.result.value);
    dbg('post-verify state', JSON.stringify(st));
    if (st?.success) return 'done';
    if (st?.fail) console.log(`[captcha] ผิด — ${st.failTxt || 'โจทย์ใหม่กำลังมา'}`);
  } catch {}
}

const MAX_REFRESH = 4; // จำกัดจำนวนครั้งที่กดโหลดโจทย์ใหม่ต่อ captcha หนึ่ง — กันวนรีเฟรชไม่จบ

async function solverLoop(cdp, isDone) {
  const deadline = Date.now() + 60000;
  const attempted = new Set();
  const attemptedGrids = [];
  const gridRetry = {};
  let prev = null, tries = 0, notified = false, lastSprite = null, refreshes = 0;
  await sleep(1200);
  while (!isDone() && Date.now() < deadline && tries < 3) {
    let shot;
    try {
      shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    } catch (e) { dbg('screenshot fail', e.message); await sleep(700); continue; }
    if (DBG) {
      const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'captures');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `cap-${Date.now()}.png`), Buffer.from(shot.data, 'base64'));
    }
    const { px, w, h } = toArgb(Buffer.from(shot.data, 'base64'));
    // screenshot is in device px; mouse events use CSS px
    const scale = await cdp.send('Runtime.evaluate', {
      expression: 'window.devicePixelRatio', returnByValue: true,
    }).then(r => r.result.value || 1).catch(() => 1);
    dbg(`capture ${w}x${h} dpr=${scale}`);

    // --- image-choice grid via the widget DOM + source sprite ---
    const iws = await iframeWs();
    if (DBG && !iws) dbg('no iframe target');
    if (iws) {
      let icdp = null;
      try {
        icdp = new Cdp(iws);
        await icdp.ready;
        // the OOPIF does not inherit the page's device-metrics override and
        // lays out wider than the 360px iframe element (clipped) — force the
        // doc viewport to match so coords map 1:1 and every cell is clickable
        await icdp.send('Emulation.setDeviceMetricsOverride', {
          width: 360, height: 360, deviceScaleFactor: 1, mobile: false,
        }).catch(() => {});
        const info = await icdp.send('Runtime.evaluate', { expression: GRID_INFO, returnByValue: true })
          .then(r => r.result.value);
        if (DBG && !info?.url) dbg('iframe ok but no sprite', JSON.stringify(info));
        if (info?.url) {
          // dedupe on sprite CONTENT — a refreshed puzzle can reuse the URL
          let hash = null;
          try { hash = await spriteHash(info.url); } catch (e) { dbg('sprite fetch fail', e.message); }
          if (hash && hash !== lastSprite) {
            lastSprite = hash; await sleep(600); icdp.close(); continue; // let it settle
          }
          if (hash && !attempted.has(hash)) {
            const fr = await cdp.send('Runtime.evaluate', { expression: PAGE_IFRAME_RECT, returnByValue: true })
              .then(r => r.result.value);
            const solved = await solveImageGrid(cdp, info, fr, icdp);
            if (solved === 'retry') {
              // sprite won't segment / model failed twice → cycle to a new challenge
              gridRetry[hash] = (gridRetry[hash] || 0) + 1;
              if (gridRetry[hash] >= 2 && refreshes < MAX_REFRESH) {
                if (await clickWidgetRefresh(cdp, icdp)) {
                  refreshes++;
                  console.log(`[captcha] วิเคราะห์โจทย์ไม่ได้ — โหลดโจทย์ใหม่ (${refreshes}/${MAX_REFRESH})`);
                  lastSprite = null;
                }
              }
              icdp.close(); continue;
            }
            attempted.add(hash);
            tries++;
            icdp.close();
            await sleep(2500);
            continue;
          }
          icdp.close();
        } else {
          // widget present but no known challenge DOM (e.g. click-in-order icons) →
          // press its reload control to cycle to a solvable challenge instead of stalling
          let did = false;
          if (refreshes < MAX_REFRESH) did = await clickWidgetRefresh(cdp, icdp);
          icdp.close();
          if (did) {
            refreshes++;
            console.log(`[captcha] โจทย์แบบนี้แก้อัตโนมัติไม่ได้ — โหลดโจทย์ใหม่ (ครั้งที่ ${refreshes}/${MAX_REFRESH})`);
            lastSprite = null;
            await sleep(1400);
            continue;
          }
        }
      } catch (e) { dbg('iframe grid fail', e.message); try { icdp?.close(); } catch {} }
    }

    // --- rendered-pixel grid fallback (mobile-style layout) ---
    const cells = Grid.find(px, w, h);
    if (cells) {
      const confirm = Grid.confirmButton(px, w, h, cells);
      if (!confirm) { await sleep(400); continue; }
      const frame = new Grid.ImageChoiceFrame(px, w, h, cells, confirm);
      if (attemptedGrids.some(g => g.samePuzzle(frame))) { await sleep(700); continue; }
      attemptedGrids.push(frame);
      tries++;
      console.log(`[captcha] วิเคราะห์ภาพ 6 ช่องด้วย MobileNet… (ครั้งที่ ${tries}/3)`);
      try {
        const imgs = frame.cellImages(px, w);
        const argb = imgs.map(im => ({ w: im.w, h: im.h, pixels: Array.from(im.pixels) }));
        const r = await cdp.send('Runtime.evaluate', {
          expression: `window.__pickCell(${JSON.stringify(argb)})`,
          awaitPromise: true, returnByValue: true,
        });
        const idx = r.result.value.index;
        dbg('grid distances', r.result.value.distances.map(d => d.toFixed(3)).join(' '), '→ pick', idx);
        const c = cells[idx];
        await tap(cdp, (c.left + c.right) / 2 / scale, (c.top + c.bottom) / 2 / scale);
        await sleep(500);
        await tap(cdp, (confirm.left + confirm.right) / 2 / scale, (confirm.top + confirm.bottom) / 2 / scale);
        console.log(`[captcha] เลือกภาพที่ ${idx + 1} + กด OK แล้ว`);
        await sleep(2500);
      } catch (e) {
        dbg('grid solve fail', e.message);
        console.log(`[captcha] MobileNet ใช้ไม่ได้ (${e.message}) — เลือกเองในหน้าต่างได้เลย`);
        return;
      }
      continue;
    }

    // --- slider challenge ---
    const move = Solver.find(px, w, h);
    if (!move) {
      prev = null;
      if (!notified && Date.now() > deadline - 52000) {
        notified = true;
        console.log('[captcha] ตัวแก้หาโจทย์ไม่เจอ — ลากเองในหน้าต่าง Chrome ได้เลย');
      }
      await sleep(650);
      continue;
    }
    dbg(`move ${move.method} ${move.fromX.toFixed(0)},${move.fromY.toFixed(0)} → ${move.toX.toFixed(0)} conf=${move.confidence.toFixed(1)} fp=${move.fingerprint}`);
    if (attempted.has(move.fingerprint)) { prev = null; await sleep(650); continue; }
    const frame = new Solver.SliderFrame(move, px, w, h);
    if (!prev || !frame.samePuzzle(prev)) { prev = frame; await sleep(650); continue; }
    // stable puzzle seen twice → drag
    prev = null;
    attempted.add(move.fingerprint);
    tries++;
    console.log(`[captcha] ลากอัตโนมัติ ครั้งที่ ${tries}/3 (${move.method})`);
    const fx = move.fromX / scale, fy = move.fromY / scale, tx = move.toX / scale;
    try {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: fx, y: fy, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 60; i++) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: fx + (tx - fx) * i / 60, y: fy, button: 'left' });
        await sleep(20);
      }
      await sleep(120);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: tx, y: fy, button: 'left', clickCount: 1 });
    } catch (e) { dbg('drag fail', e.message); }
    await sleep(2500); // wait for verify / new puzzle
  }
  if (!isDone() && tries >= 3)
    console.log('[captcha] ตัวแก้ลองครบ 3 ครั้ง — แก้เองในหน้าต่าง Chrome ได้เลย');
}

// Release the HTTP server + Chrome so the process can exit after batch runs.
// Also aborts any in-flight solveCaptcha so callers don't wait for the timeout.
export function closeCaptcha() {
  try { pending?.rej?.(new Error('CAPTCHA aborted')); } catch {}
  pending = null;
  try { server?.close(); } catch {}
  try { chromeProc?.kill(); } catch {}
  server = null; chromeProc = null;
}

// Opens the captcha in an auto-driven Chrome; resolves with {ticket, randstr}.
// If the solver gives up, the window stays open for manual solving.
export function solveCaptcha(timeoutMs = 180000) {
  ensureServer();
  const url = `http://127.0.0.1:${PORT}/`;
  let done = false;
  const isDone = () => done;
  (async () => {
    try {
      await launchChrome(url);
      const wsUrl = await waitCdpTarget(url);
      const cdp = new Cdp(wsUrl);
      await cdp.ready;
      await cdp.send('Page.enable');
      // reload every call — a reused page keeps done=true and won't re-show
      await cdp.send('Page.navigate', { url });
      await sleep(800);
      // NOTE: no Emulation.setDeviceMetricsOverride here — overriding the
      // main page makes the captcha OOPIF lay out at ~720px while its element
      // stays 360px, clipping half the grid. The real 680x980 window is fine.
      await solverLoop(cdp, isDone);
      cdp.close();
    } catch (e) {
      console.log(`[captcha] auto-solver ใช้ไม่ได้ (${e.message}) — fallback เปิด browser ปกติ`);
      openUrl(url);
    }
  })();
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { pending = null; reject(new Error('CAPTCHA timeout')); }, timeoutMs);
    pending = {
      res: (j) => { done = true; clearTimeout(t); resolve(j); },
      rej: (e) => { done = true; clearTimeout(t); reject(e); },
    };
  });
}
