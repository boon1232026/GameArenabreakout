// Arena Breakout farm dashboard — local web UI
//   node bot/dashboard.mjs  →  http://localhost:8780
// ตั้งค่า: อัปโหลด/วางไฟล์บัญชี, กฎซื้อ-ขาย, เช็กกำไร, รัน batch + ดู log สด
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ArenaClient, CMD } from './arena.mjs';
import { closeCaptcha } from './captcha.mjs';

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const ITEMS_PATH = path.join(baseDir, 'items.json');
const CONFIG_PATH = path.join(baseDir, 'dashboard.config.json');
const RESULTS_PATH = path.join(baseDir, 'arena-results.json');
const PORT = Number(process.env.AB_DASH_PORT || 8780);

let lastResults = {};
try { lastResults = JSON.parse(fs.readFileSync(RESULTS_PATH, 'utf8')); } catch {}

const state = {
  running: false,
  stopRequested: false,
  probing: false,
  scan: { running: false, i: 0, n: 0, results: [], error: '', stop: false },
  progress: { i: 0, n: 0, email: '' },
  log: [],
  results: lastResults,
  config: {
    accounts: [], buyRules: [], sellRules: [], catalog: [],
    settings: { delayMs: 3000, marginPct: 10, sellUnder: 1, auto: true, autoBudget: 30000, autoSellInv: true, contacts: true, contactsOnly: [3], loop: false, loopWaitMin: 10, sellAtLoss: true },
  },
};

function loadConfig() {
  try { Object.assign(state.config, JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'))); } catch {}
  if (!state.config.accounts.length) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(baseDir, 'accounts.local.json'), 'utf8'));
      if (Array.isArray(raw)) state.config.accounts = raw;
    } catch {}
  }
  try { state.items = JSON.parse(fs.readFileSync(ITEMS_PATH, 'utf8')); } catch { state.items = []; }
  try { state.items.push(...JSON.parse(fs.readFileSync(path.join(baseDir, 'item-names-extra.json'), 'utf8'))); } catch {}
}
const saveConfig = () => fs.writeFileSync(CONFIG_PATH, JSON.stringify(state.config, null, 2));

function pushLog(m) {
  const line = `${new Date().toTimeString().slice(0, 8)} ${m}`;
  state.log.push(line);
  if (state.log.length > 2000) state.log.splice(0, state.log.length - 2000);
  console.log(line);
}

function parseAccounts(text) {
  text = text.trim();
  if (!text) return [];
  if (text.startsWith('[')) return JSON.parse(text).filter((a) => a.email && a.password);
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    .map((l) => { const [email, password] = l.split(/[,;\t]/); return { email: email?.trim(), password: password?.trim() }; })
    .filter((a) => a.email && a.password);
}

function newClient() {
  const c = new ArenaClient();
  c.log = pushLog;
  return c;
}

async function runBatch() {
  const { accounts, buyRules, sellRules, settings } = state.config;
  state.running = true;
  state.stopRequested = false;
  state.log = [];                       // เคลียร์ log รอบก่อน
  state.results = {};
  try { fs.writeFileSync(RESULTS_PATH, '{}'); } catch {}
  state.progress = { i: 0, n: accounts.length, email: '' };
  const onlyMode = settings.contacts !== false && settings.contactsOnly?.length > 0; // ใส่ "เฉพาะ id" = โหมดสายข่าวอย่างเดียว ไม่ทำอย่างอื่น
  const auto = settings.auto && !onlyMode ? {
    items: state.items.map((x) => x.id),
    marginPct: settings.marginPct ?? 10,
    sellUnder: settings.sellUnder ?? 1,
    budget: settings.autoBudget || 30000,
    maxItems: 20,
    sellInv: settings.autoSellInv !== false,
  } : null;
  pushLog(`เริ่ม batch ${accounts.length} บัญชี${onlyMode ? ` [สายข่าวเท่านั้น: id ${settings.contactsOnly.join(',')} — ไม่ทำตลาด/กฎอื่น]` : auto ? ` [AUTO: สแกน ${auto.items.length} สินค้า → คำนวนงบจากยอดเงิน → ซื้อขาย+เก็บเงิน]` : ` (buy=${buyRules.length} sell=${sellRules.length} rules)`}`);
  const client = newClient();
  let round = 0;
  do {
  round++;
  if (settings.loop && round > 1) pushLog(`===== รอบที่ ${round} =====`);
  for (let i = 0; i < accounts.length; i++) {
    if (state.stopRequested) { pushLog('หยุดตามคำสั่ง'); break; }
    const a = accounts[i];
    state.progress = { i: i + 1, n: accounts.length, email: a.email };
    pushLog(`=== [${i + 1}/${accounts.length}] ${a.email} ===`);
    try {
      state.results[a.email] = await client.run(a.email, a.password, null, {
        buyRules: onlyMode ? [] : (buyRules || []).filter((r) => Number(r.item) > 0),
        sellRules: onlyMode ? [] : (sellRules || []).filter((r) => Number(r.item) > 0),
        auto,
        contacts: settings.contacts !== false ? {
          marginPct: settings.contactsMarginPct ?? settings.marginPct ?? 10,
          maxBuys: settings.contactsMaxBuys ?? 10,
          only: settings.contactsOnly,
          stackSize: settings.contactsStackSize ?? 0,
          sellUnder: settings.sellUnder ?? 1,
          liquidate: settings.contactsLiquidate === true,
          sellAtLoss: settings.sellAtLoss !== false,
        } : null,
        marginPct: settings.marginPct ?? 10,
        sellUnder: settings.sellUnder ?? 1,
        stopCheck: () => state.stopRequested,
      });
      // อัปเดตการ์ดแนะนำด้วยผลสแกนของบัญชีที่เพิ่งรัน (แสดงผลของแต่ละรอบ user)
      const au = state.results[a.email]?.auto;
      if (au?.scan) {
        state.scan.results = au.scan;
        state.scan.sell = au.sellRecs || [];
        state.scan.i = state.scan.n = au.scanned;
        state.scan.running = false;
      }
      fs.writeFileSync(RESULTS_PATH, JSON.stringify(state.results, null, 2));
    } catch (e) {
      state.results[a.email] = { error: e.message };
      pushLog(`[fail] ${a.email}: ${e.message}`);
    }
    if (i < accounts.length - 1 && !state.stopRequested) {
      await new Promise((r) => setTimeout(r, settings.delayMs || 3000));
    }
  }
  // วนรอบใหม่ถ้าเปิด loop — พัก loopWaitMin นาทีให้ของในตลาดขายออกก่อน
  if (settings.loop && !state.stopRequested) {
    const waitMin = settings.loopWaitMin || 10;
    pushLog(`จบรอบ ${round} — พัก ${waitMin} นาทีแล้วเริ่มรอบใหม่ (กดหยุดเพื่อเลิกวน)`);
    for (let w = 0; w < waitMin * 60 && !state.stopRequested; w += 5) {
      await new Promise((r) => setTimeout(r, 5000));
      if (w % 60 === 0 && w) pushLog(`[loop] เหลือ ${waitMin - w / 60} นาทีก่อนรอบใหม่`);
    }
  }
  } while (settings.loop && !state.stopRequested);
  try { closeCaptcha(); } catch {}
  state.running = false;
  state.progress.email = '';
  pushLog('batch เสร็จสิ้น');
}

// login บัญชีแรก แล้ว batch-query ladder ของทุกสินค้า (ทั้งหมวดหรือทั้งหมด) → หาตัวที่ spread กว้าง
async function scanMarket(group) {
  const acc = state.config.accounts[0];
  if (!acc) throw new Error('ยังไม่มีบัญชี — เพิ่มบัญชีก่อน');
  const { marketBatchBookPayload, decodeBatchBook } = await import('./arena.mjs');
  const ids = state.items.filter((x) => !group || x.group === group).map((x) => x.id);
  state.scan = { running: true, i: 0, n: ids.length, results: [], sell: [], error: '', stop: false, group: group || 'ทั้งหมด' };
  pushLog(`[scan] เริ่มสแกน ${ids.length} สินค้า (หมวด: ${group || 'ทั้งหมด'})`);
  const client = newClient();
  const CHUNK = 25;
  const books = new Map();
  try {
    await client.run(acc.email, acc.password, null, {
      checkin: false,
      afterLobby: async (conn) => {
        for (let c = 0; c < ids.length && !state.scan.stop; c += CHUNK) {
          const chunk = ids.slice(c, c + CHUNK);
          try {
            const book = decodeBatchBook(await conn.request(CMD.MARKET_BATCH_BOOK, marketBatchBookPayload(chunk)));
            for (const [id, b] of book) books.set(id, b);
            for (const id of chunk) {
              const b = book.get(id);
              state.scan.i++;
              if (!b || b.levels.length < 2) continue;
              const cheapest = b.levels[0].price;
              const next = b.levels[1].price;
              state.scan.results.push({
                item: id, cheapest, next, listings: b.total,
                spread: Math.round((next - 1 - cheapest) / cheapest * 1000) / 10,
              });
            }
          } catch (e) { pushLog(`[scan] chunk ${c}: ${e.message}`); state.scan.i += chunk.length; }
          await new Promise((r) => setTimeout(r, 150));
        }
      },
    });
    // แนะนำขาย: ของในคลังบัญชีที่สแกน ที่มีราคาในตลาด
    state.scan.sell = (client.connection?.inventory || [])
      .filter((st) => books.get(st.item)?.levels?.length)
      .map((st) => ({ item: st.item, count: st.count, price: books.get(st.item).levels[0].price }));
    if (state.scan.sell.length) pushLog(`[scan] ของในคลังขายได้ ${state.scan.sell.length} รายการ`);
  } finally {
    state.scan.results.sort((a, b) => b.spread - a.spread);
    state.scan.running = false;
    pushLog(`[scan] เสร็จ ${state.scan.i}/${state.scan.n} — พบ ${state.scan.results.length} ตัวที่มี spread`);
    try { closeCaptcha(); } catch {}
  }
}

// login บัญชีแรก แล้ว query market ของ item — ใช้ดูราคาสด / ยืนยัน item id
async function probeMarket(item) {
  const acc = state.config.accounts[0];
  if (!acc) throw new Error('ยังไม่มีบัญชี — เพิ่มบัญชีก่อน');
  const client = newClient();
  let out = null;
  const r = await client.run(acc.email, acc.password, null, {
    checkin: false,
    afterLobby: async (conn) => {
      const { decodeMarketListings, decodeOrderBook, marketListPayload, marketBookPayload } = await import('./arena.mjs');
      const listings = decodeMarketListings(await conn.request(CMD.MARKET_LIST, marketListPayload(item)));
      const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item)));
      out = { listings: listings.length, cheapest: listings.sort((a, b) => a.price - b.price)[0]?.price, book: book.slice(0, 8) };
    },
  });
  if (!out) throw new Error(r.error || 'probe failed');
  return out;
}

const PAGE = `<!doctype html><html lang="th"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Arena Bot Dashboard</title>
<style>
:root{--bg:#0f1420;--card:#1a2233;--line:#2a3550;--tx:#dfe6f5;--mut:#8a96b3;--acc:#4f8cff;--ok:#37c871;--warn:#f0a44a;--bad:#ef5b6b}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--tx);font:14px/1.5 -apple-system,Segoe UI,Roboto,sans-serif}
.wrap{max-width:1150px;margin:0 auto;padding:16px}h1{font-size:20px;margin:8px 0 16px}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin-bottom:14px}
.card h2{font-size:15px;margin:0 0 10px;color:var(--acc)}
table{width:100%;border-collapse:collapse}th,td{padding:6px 6px;text-align:left;border-bottom:1px solid var(--line);font-size:13px}
th{color:var(--mut);font-weight:600}input,textarea,select{background:#0d1220;color:var(--tx);border:1px solid var(--line);border-radius:8px;padding:6px 8px;font:inherit;width:100%;min-width:0}
textarea{min-height:100px;font-family:ui-monospace,monospace;font-size:12px}
button{background:var(--acc);border:0;color:#fff;border-radius:8px;padding:7px 14px;font:inherit;cursor:pointer;white-space:nowrap}
button.ghost{background:transparent;border:1px solid var(--line);color:var(--tx)}
button.danger{background:var(--bad)}button:disabled{opacity:.4;cursor:default}
.row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.badge{background:#0d1220;border:1px solid var(--line);border-radius:20px;padding:2px 10px;font-size:12px;color:var(--mut)}
.ok{color:var(--ok)}.warn{color:var(--warn)}.bad{color:var(--bad)}.mut{color:var(--mut)}
#log{background:#0a0e18;border:1px solid var(--line);border-radius:10px;padding:10px;height:260px;overflow-y:auto;font-family:ui-monospace,monospace;font-size:12px;white-space:pre-wrap}
#log .logtbl{width:auto;border-collapse:collapse;margin:3px 0 3px 26px;white-space:normal}
#log .logtbl th,#log .logtbl td{padding:1px 14px 1px 0;border-bottom:1px solid #1c2536;font-size:12px;text-align:left;vertical-align:top}
#log .logtbl th{color:var(--mut);font-weight:600}
#log .logtbl td.r{text-align:right;font-variant-numeric:tabular-nums}
#log .logtbl tr:last-child td{border-bottom:0}
#log .lpos{color:var(--ok)}#log .lneg{color:var(--bad)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}@media(max-width:950px){.grid{grid-template-columns:1fr}}
.small{font-size:12px}.probeRes{color:var(--ok);font-size:12px}
.pickpop{position:absolute;background:#0d1220;border:1px solid var(--acc);border-radius:8px;max-height:280px;overflow-y:auto;z-index:99;box-shadow:0 6px 24px #000a}
.pickopt{padding:6px 10px;cursor:pointer;font-size:13px;border-bottom:1px solid var(--line)}
.pickopt:hover{background:#223050}
.spread-good{color:var(--ok);font-weight:700}.spread-mid{color:var(--warn)}.spread-low{color:var(--mut)}
.pill{display:inline-block;border-radius:20px;padding:1px 10px;font-size:11px;font-weight:600;white-space:nowrap}
.p-ok{background:#0f2b1c;color:var(--ok)}.p-bad{background:#2b1418;color:var(--bad)}.p-warn{background:#2b2114;color:var(--warn)}
.resSum{display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px;font-size:12px;color:var(--mut)}
.resSum .rs{display:inline-flex;align-items:center;gap:7px;background:#0d1220;border:1px solid var(--line);border-radius:8px;padding:5px 11px;color:var(--tx)}
.resSum .dot{width:9px;height:9px;border-radius:50%;display:inline-block}
.resSum .rs b{font-size:13px}
.cfgGrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin-bottom:12px}
.cfgGroup{border:1px solid var(--line);border-radius:10px;padding:10px 12px;background:#0d1220}
.cfgGroup h3{font-size:12px;color:var(--acc);margin:0 0 8px;font-weight:600}
.cfgGroup label{display:flex;align-items:center;gap:8px;margin:7px 0;font-size:12px;color:var(--tx)}
.cfgGroup input[type=number],.cfgGroup input:not([type]){width:84px}
.cfgGroup input[type=checkbox]{width:auto}
.cfgGroup .small{margin:4px 0 0}
.resSum b{color:var(--tx)}
.resRow{border:1px solid var(--line);border-radius:10px;padding:9px 12px;margin-bottom:8px;background:#141b2b}
.resTop{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.resTop .num{color:var(--mut);width:20px}
.resTop .spacer{flex:1}
.resTop .stat{font-size:12px;color:var(--mut);white-space:nowrap}
.resTop .stat b{color:var(--tx)}
.resTable{width:100%;margin-top:8px;table-layout:fixed}
.resTable th{font-size:10px;color:var(--mut);font-weight:600;padding:3px 6px;text-align:center;border-bottom:1px solid var(--line);white-space:nowrap}
.resTable th:nth-child(1){width:5%}
.resTable th:nth-child(2){width:10%}
.resTable th:nth-child(3){width:24%}
.resTable th:nth-child(4){width:8%}
.resTable th:nth-child(5){width:13%}
.resTable th:nth-child(6),.resTable th:nth-child(7){width:13%}
.resTable th:nth-child(8){width:14%}
.resTable td:nth-child(3){text-align:left;display:flex;align-items:center}
.resTable .inm{overflow:hidden;text-overflow:ellipsis;min-width:0}
.resTable td:nth-child(8){white-space:nowrap}
.resTable td{padding:3px 6px;font-size:11px;border-bottom:1px solid var(--line);vertical-align:middle;overflow:hidden;text-overflow:ellipsis;text-align:center;white-space:nowrap}
.resTable tr:last-child td{border-bottom:none}
.resTable .r{text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
.tg{display:inline-block;font-size:9px;font-weight:600;border-radius:4px;padding:0 5px;margin-right:6px;white-space:nowrap}
.tg-b{background:#16305c;color:#9ec2ff}.tg-s{background:#10351f;color:#7fe0a8}
.resTable .ok{color:var(--ok)}.resTable .mut{color:var(--mut)}
.iico{width:34px;height:34px;object-fit:contain;vertical-align:-10px;margin-right:7px;border-radius:5px}
.iico-ph{display:inline-block;width:34px;height:34px;vertical-align:-10px;margin-right:7px;border-radius:5px;background:#0d1220;border:1px solid var(--line);color:var(--mut);font-size:12px;line-height:32px;text-align:center}
.stat b.c-acc{color:var(--acc)}.stat b.c-ok{color:var(--ok)}.stat b.c-warn{color:var(--warn)}.stat b.c-npc{color:#7fd4ff}.stat b.c-gold{color:#ffd166}
</style></head><body><div class="wrap">
<div class="row"><h1>Arena Bot — Farm Dashboard</h1>
<span class="badge" id="accBadge"></span><span class="badge" id="runBadge"></span></div>

<div class="card"><h2>1. บัญชี (email,password — ทีละบรรทัด หรือ JSON)</h2>
<div class="row" style="margin-bottom:8px">
<input type="file" id="accFile" accept=".txt,.csv,.json" style="width:auto">
<button class="ghost" onclick="saveAccounts()">บันทึกบัญชี</button>
<span class="mut small" id="accInfo"></span></div>
<textarea id="accounts" oninput="accDirty=true" placeholder="email@x.com,password&#10;หรือวาง JSON [{&quot;email&quot;:&quot;..&quot;,&quot;password&quot;:&quot;..&quot;}]"></textarea>
<div id="accList" style="max-height:180px;overflow-y:auto;margin-top:8px"></div></div>

<div class="card" style="display:none"><h2>2. Auto Trade — ระบบแนะนำเอง + ซื้อขายเก็บเงินอัตโนมัติ</h2>
<div class="row" style="margin-bottom:6px">
<span class="badge" id="scanProg">แสดงผลตอนรันแต่ละบัญชี</span>
<label class="small">กำไร≥% <input id="scanMin" type="number" value="8" style="width:64px" oninput="renderScan()"></label>
<button class="ghost" onclick="startScan()">สแกนเอง (ไม่ซื้อขาย)</button>
<button class="ghost danger" id="scanStopBtn" onclick="stopScan()" disabled>หยุด</button></div>
<b class="small" style="color:var(--ok)">แนะนำซื้อ — spread กว้างสุด (ซื้อถูกสุด → ลงขายแพงขึ้นให้อัตโนมัติ)</b>
<div id="scanBox" style="max-height:300px;overflow-y:auto;margin-top:4px"></div>
<b class="small" style="display:block;margin-top:10px;color:var(--warn)">แนะนำขาย — ของในคลังบัญชีที่รันอยู่ ที่ตลาดรับซื้อ</b>
<div id="sellRecBox" style="max-height:160px;overflow-y:auto;margin-top:4px"></div>

<details style="margin-top:12px"><summary class="small mut" style="cursor:pointer">หมวดสินค้า + กฎเอง (optional — โหมด Auto ไม่ต้องตั้งอะไร)</summary>
<div class="row" style="margin:8px 0">
<select id="catSel" onchange="renderCat()" style="width:240px"></select>
<input id="catFilter" placeholder="ค้นหาชื่อ/id…" oninput="renderCat()" style="width:180px">
<button class="ghost" onclick="addWholeCat()">+ เฝ้าดูทั้งหมวด</button>
<span class="badge" id="catCount"></span></div>
<div style="max-height:220px;overflow-y:auto">
<table><thead><tr><th style="width:44px"></th><th style="width:130px">item id</th><th>ชื่อ</th><th style="width:60px"></th></tr></thead>
<tbody id="catBody"></tbody></table></div>

<h2 style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">Watchlist (ซื้อถูกสุด → ขายต่ออัตโนมัติ)</h2>
<table><thead><tr><th>สินค้า</th><th>ซื้อ≤</th><th>จำนวน/บัญชี</th><th>กำไร≥%</th><th></th></tr></thead>
<tbody id="buyBody"></tbody></table>
<button class="ghost" style="margin-top:8px" onclick="addRule('buy')">+ เพิ่มสินค้า</button>
<div class="mut small" style="margin-top:6px">รองรับทั้งของชิ้นเดียว (armor/rig) และของ stack (กระสุน/กระเป๋า/ยา) — ฿ = ราคาสด</div>

<h2 style="margin-top:14px;border-top:1px solid var(--line);padding-top:12px">ขายของในคลัง (ของที่มีอยู่แล้ว)</h2>
<table><thead><tr><th>สินค้า</th><th>ราคาขาย</th><th>จำนวน</th><th></th></tr></thead>
<tbody id="sellBody"></tbody></table>
<button class="ghost" style="margin-top:8px" onclick="addRule('sell')">+ เพิ่มกฎขาย</button></details>
<div class="mut small" style="margin-top:8px">ชื่อเป็นภาษาจีนจาก DB ทางการ (id ตรงกับ INTL)</div></div>

<div class="card"><h2>2. ตั้งค่า + เริ่มทำงาน <span id="savedTag" class="mut small" style="font-weight:400"></span></h2>
<div class="cfgGrid">
<div class="cfgGroup"><h3>สายข่าว</h3>
<label title="ใส่ id = โหมดสายข่าวอย่างเดียว: ไม่ซื้อตลาด/ไม่ใช้กฎอื่น และข้ามบัญชีที่ไม่มีตัวนี้ — 3=ดิค วินสัน(แลกของ: ปืน/เกราะ) · 6=ร้านกระสุน · 7=ร้านยา · 9=ร้านเกียร์ · 101=พรีเมียม · เว้นว่าง=สแกนทุกตัว">เฉพาะ id <input id="contactsOnly" placeholder="ว่าง=ทุกตัว" onchange="saveAll(true)"></label>
<label title="ของที่ซื้อมาเป็นกองใหญ่ เช่น กระสุน 120 นัด — ใส่เลข = แบ่งลงขายทีละกองเล็ก">แบ่งขายทีละ <input id="contactsStack" type="number" min="0" placeholder="0" onchange="saveAll(true)"> นัด/ชิ้น</label>
<label title="ติ๊ก = ขายทิ้งแม้ขาดทุน (เคลียร์คลัง) · ไม่ติ๊ก = ถ้าราคาขายต่ำกว่าทุนจะเก็บไว้ไม่ขาย — ใช้กับของที่ตลาดไม่รับแล้วต้องขาย NPC หรือของที่ราคาตลาดตกต่ำกว่าทุน"><input id="sellAtLoss" type="checkbox" onchange="saveAll(true)"> ขายของที่ขาดทุน</label>
<div class="mut small">เช่น ซื้อกระสุนมา 120 นัด → ใส่ 10 = ลงขาย 12 รายการ รายการละ 10 นัด (ขายออกง่ายกว่า) · ใส่ 0 = ขายทั้งกองล็อตเดียว</div>
<div class="mut small">เฉพาะ id: 3 = ดิค วินสัน · ใส่แล้วซื้อจากเขาอย่างเดียว ไม่ทำอย่างอื่น</div></div>
<div class="cfgGroup"><h3>ตลาด / Auto</h3>
<label>งบซื้อ/บัญชี <input id="autoBudget" type="number" onchange="saveAll(true)"></label>
</div>
</div>
<input id="sellUnder" type="hidden" value="1">
<input id="marginPct" type="hidden" value="10">
<div class="row">
<button onclick="saveAll()">บันทึก</button>
<button id="startBtn" onclick="startRun()">เริ่มทำงาน</button>
<button class="danger" id="stopBtn" onclick="stopRun()" disabled>หยุด</button>
<span class="badge" id="prog"></span></div>
<div class="mut small" style="margin-top:6px">โหมด Auto คำนวนเองทุกอย่างต่อบัญชี: login → เช็คอิน → เก็บเงินจดหมาย → สแกน 811 สินค้า → เลือก top 20 ตัว spread กว้างสุด → แบ่ง "งบซื้อ" ต่อสินค้าคำนวนจำนวนเอง → ซื้อ+ลงขายต่อ → ลงขายของในคลัง → logout · งบซื้อ = เพดานใช้จ่ายต่อบัญชีต่อรอบ (ระบบนับยอดจริงหยุดเมื่อครบ) · ไม่เปิด Auto = ใช้ watchlist/กฎขายเอง</div></div>

<div class="card"><h2>Log สด <span style="float:right"><button class="ghost" style="font-size:11px" onclick="copyLog(this)">คัดลอก</button> <button class="ghost" style="font-size:11px" onclick="clearLog()">ล้าง log</button></span></h2><div id="log"></div></div>
<div class="card"><h2>ผลลัพธ์</h2><div id="results" class="small"></div></div>
<datalist id="itemList"></datalist>
</div>
<script>
let S=null,ITEMS=[],CATS=[],accDirty=false;
const $=id=>document.getElementById(id);
async function api(p,m,b){const r=await fetch('/api/'+p,{method:m||'GET',headers:{'Content-Type':'application/json'},body:b?JSON.stringify(b):undefined});return r.json()}
function esc(s){return String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]))}
function iName(x){return x?(x.nameTh||x.name||''):''}
function itemInput(kind,i,v){return '<input class="pickin" data-kind="'+kind+'" data-i="'+i+'" value="'+esc(v)+'" placeholder="พิมพ์ชื่อ/id…" autocomplete="off" onfocus="pickOpen(this)" oninput="pickOpen(this)" onchange="editRule(\\''+kind+'\\','+i+',\\'item\\',this.value)">'}
let pickEl=null;
function pickOpen(inp){
  pickClose();
  const q=inp.value.trim().toLowerCase();
  const list=ITEMS.filter(x=>!q||String(x.id).includes(q)||x.name.toLowerCase().includes(q)||(x.nameTh||'').toLowerCase().includes(q)).slice(0,40);
  const d=document.createElement('div');d.className='pickpop';
  d.innerHTML=list.map(x=>'<div class="pickopt" onmousedown="pickSel(\\''+x.id+'\\')">'+x.id+' — '+esc(iName(x))+' <span class="mut small">'+esc(x.cat)+'</span></div>').join('')||'<div class="pickopt mut">ไม่พบสินค้า</div>';
  document.body.appendChild(d);
  const r=inp.getBoundingClientRect();
  d.style.left=(r.left+window.scrollX)+'px';d.style.top=(r.bottom+window.scrollY)+'px';d.style.minWidth=Math.max(r.width,340)+'px';
  pickEl={d,inp};
}
function pickSel(id){if(!pickEl)return;const inp=pickEl.inp;inp.value=id;pickClose();inp.dispatchEvent(new Event('change'))}
function pickClose(){if(pickEl){pickEl.d.remove();pickEl=null}}
document.addEventListener('click',e=>{if(pickEl&&e.target!==pickEl.inp&&!pickEl.d.contains(e.target))pickClose()});
document.addEventListener('scroll',()=>{if(pickEl)pickClose()},true);
function catName(id){const c=ITEMS.find(x=>x.id===Number(id))||S.config.catalog.find(x=>String(x.id)===String(id));return c?esc(iName(c)):''}
function renderCat(){
  const g=$('catSel').value,q=$('catFilter').value.trim().toLowerCase();
  const list=ITEMS.filter(x=>(!g||x.group===g)&&(!q||x.name.toLowerCase().includes(q)||(x.nameTh||'').toLowerCase().includes(q)||String(x.id).includes(q)));
  $('catCount').textContent=list.length+' ชิ้น';
  $('catBody').innerHTML=list.slice(0,300).map(x=>'<tr>'+
    '<td>'+(x.icon?'<img src="'+x.icon+'" style="width:34px;height:34px;border-radius:6px;background:#0d1220" loading="lazy" onerror="this.style.display=\\'none\\'">':'')+'</td>'+
    '<td class="mut">'+x.id+'</td><td>'+esc(iName(x))+'<div class="mut small">'+esc(x.cat)+'</div></td>'+
    '<td class="row"><button class="ghost" title="เพิ่มเข้า watchlist" onclick="quickAdd(\\'buy\\','+x.id+')">+เฝ้าดู</button><button class="ghost" title="เพิ่มกฎขาย" onclick="quickAdd(\\'sell\\','+x.id+')">+ขาย</button></td></tr>').join('')||'<tr><td colspan=4 class="mut">ไม่พบสินค้า</td></tr>';
}
function quickAdd(kind,item){
  const arr=kind==='buy'?S.config.buyRules:S.config.sellRules;
  if(arr.some(r=>r.item===item))return alert('มีในกฎแล้ว');
  arr.push(kind==='buy'?{item,qty:1,label:catName(item)}:{item,qty:1,label:catName(item)});
  saveAll(true).then(refresh);
}
function addWholeCat(){
  const g=$('catSel').value;
  const list=ITEMS.filter(x=>!g||x.group===g);
  const fresh=list.filter(x=>!S.config.buyRules.some(r=>r.item===x.id));
  if(!fresh.length)return alert('หมวดนี้อยู่ใน watchlist หมดแล้ว');
  if(!confirm('เพิ่ม '+fresh.length+' สินค้าในหมวด "'+(g||'ทั้งหมด')+'" เข้า watchlist?\\n(ยิ่งเยอะยิ่งใช้เวลาต่อบัญชีนาน — สินค้าละ ~2-4 วินาที)'))return;
  fresh.forEach(x=>S.config.buyRules.push({item:x.id,qty:1,label:iName(x)}));
  saveAll(true).then(refresh);
}
async function startScan(){
  const g=$('catSel').value||'';
  const n=ITEMS.filter(x=>!g||x.group===g).length;
  if(!confirm('สแกน '+(g||'ทุกหมวด')+' ('+n+' สินค้า) — login บัญชีแรกแล้วไล่ดูราคาทีละชิ้น\\nใช้เวลาประมาณ '+Math.round(n*0.6/60)+' นาที เริ่มเลย?'))return;
  await api('scan','POST',{group:g});
}
async function stopScan(){await api('scanstop','POST')}
function renderScan(){
  const sc=S.scan||{results:[]};
  $('scanProg').textContent=sc.running?('สแกน '+sc.i+'/'+sc.n+' · เจอ '+sc.results.length+' ตัว'):(sc.n?('เสร็จ '+sc.i+'/'+sc.n+' · '+sc.results.length+' ตัวมี spread'):'');
  $('scanStopBtn').disabled=!sc.running;
  const min=Number($('scanMin').value)||0;
  const rows=(sc.results||[]).filter(x=>x.spread>=min).slice(0,150);
  const box=$('scanBox'),st=box.scrollTop;
  box.innerHTML=rows.length?'<table><thead><tr><th></th><th>item id</th><th>ชื่อ</th><th>ถูกสุด</th><th>ราคาถัดไป</th><th>spread%</th><th></th></tr></thead><tbody>'+
    rows.map(x=>{const it=ITEMS.find(y=>y.id===x.item)||{};
      const cls=x.spread>=15?'spread-good':(x.spread>=8?'spread-mid':'spread-low');
      return '<tr><td>'+(it.icon?'<img src="'+it.icon+'" style="width:30px;height:30px;border-radius:6px" loading="lazy" onerror="this.style.display=\\'none\\'">':'')+'</td>'+
      '<td class="mut">'+x.item+'</td><td>'+esc(iName(it))+'</td>'+
      '<td>'+x.cheapest.toLocaleString()+'</td><td>'+x.next.toLocaleString()+'</td>'+
      '<td class="'+cls+'">'+x.spread+'%</td>'+
      '<td><button class="ghost" onclick="quickAdd(\\'buy\\','+x.item+')">+เฝ้าดู</button></td></tr>'}).join('')+
    '</tbody></table>':(sc.running?'<div class="mut small">กำลังสแกน…</div>':'<div class="mut small">ยังไม่มีผลสแกน</div>');
  box.scrollTop=st;
  const sb=$('sellRecBox'),ss=sb.scrollTop;
  sb.innerHTML=(sc.sell||[]).length?'<table><thead><tr><th></th><th>item id</th><th>ชื่อ</th><th>ในคลัง</th><th>ขายได้@</th></tr></thead><tbody>'+
    sc.sell.map(x=>{const it=ITEMS.find(y=>y.id===x.item)||{};
      return '<tr><td>'+(it.icon?'<img src="'+it.icon+'" style="width:26px;height:26px;border-radius:5px" loading="lazy" onerror="this.style.display=\\'none\\'">':'')+'</td>'+
      '<td class="mut">'+x.item+'</td><td>'+esc(iName(it))+'</td><td>×'+x.count+'</td><td class="warn">'+(x.price||0).toLocaleString()+'</td></tr>'}).join('')+
    '</tbody></table>':'<div class="mut small">— (แสดงหลังสแกนเสร็จ: ของในคลังบัญชีแรกที่ตลาดรับซื้อ)</div>';
  sb.scrollTop=ss;
}

function render(){
  const c=S.config;
  $('accBadge').textContent='บัญชี: '+c.accounts.length;
  $('runBadge').textContent=S.running?'กำลังทำงาน':(S.probing?'กำลัง probe':'ว่าง');
  $('accInfo').textContent=c.accounts.length?c.accounts.length+' บัญชีพร้อม':'ยังไม่มีบัญชี';
  $('accList').innerHTML=c.accounts.length?'<table><tbody>'+c.accounts.map((a,i)=>
    '<tr><td class="mut" style="width:34px">'+(i+1)+'</td><td>'+esc(a.email)+'</td>'+
    '<td class="mut">'+esc(String(a.password||'').replace(/./g,'•'))+'</td></tr>').join('')+'</tbody></table>':'';
  $('prog').textContent=S.running?('['+S.progress.i+'/'+S.progress.n+'] '+S.progress.email):'';
  $('startBtn').disabled=S.running||S.probing;$('stopBtn').disabled=!S.running;
  const lg=$('log');const atBottom=lg.scrollTop+lg.clientHeight>=lg.scrollHeight-20;
  let html='',tbl='';
  const flush=()=>{if(tbl){html+='<table class="logtbl">'+tbl+'</table>';tbl='';}};
  for(const raw of S.log){
    for(const rawLine of raw.split('\\n')){
      const line=rawLine.replace(/^\\d{2}:\\d{2}:\\d{2} /,'');
      if(line.startsWith('[tbl]')){
        const cells=line.slice(5).split('|').map(c=>c.trim());
        const isHead=!tbl;
        tbl+='<tr>'+cells.map(c=>{
          const cls=/^[+\\-−×]?[\\d×]/.test(c)?'r':'';
          const col=/^\\+[\\d,]/.test(c)?'lpos':(/^-\\d|^−/.test(c)?'lneg':'');
          return isHead?'<th>'+esc(c)+'</th>':'<td class="'+[cls,col].filter(Boolean).join(' ')+'">'+esc(c)+'</td>';
        }).join('')+'</tr>';
      }else{flush();html+=esc(rawLine)+'\\n';}
    }
  }
  flush();
  lg.innerHTML=html;if(atBottom)lg.scrollTop=lg.scrollHeight;
  const entries=Object.entries(S.results||{});
  if(!entries.length){$('results').innerHTML='<div class="mut">ยังไม่มีผลลัพธ์ — กด "เริ่มทำงาน" เพื่อเริ่ม</div>';}
  else{
    const nm=id=>{const x=ITEMS.find(i=>String(i.id)===String(id));const n=x?iName(x):'';return n?esc(n):esc(String(id))};
    const ico=id=>{const x=ITEMS.find(i=>String(i.id)===String(id));
      return x&&x.icon?'<img class="iico" src="'+esc(x.icon)+'" loading="lazy" onerror="this.remove()">':'<span class="iico-ph">'+(x?'·':'?')+'</span>'};
    const pill=(cls,txt)=>'<span class="pill '+cls+'">'+txt+'</span>';
    let totBuy=0,totSell=0,totNpcN=0,totSpent=0,totKoen=0,totExpect=0,totNpc=0;
    const rows=entries.map(([e,r],i)=>{
      const buys=(r.market||[]).filter(m=>m.bought);
      const sells=(r.sell||[]).filter(m=>m.listed).length+(r.autoSell||[]).filter(m=>m.price).length;
      const cb=r.contacts?.bought||[],cs=r.contacts?.sold||[];
      const boundSet=new Set((S.noMktReward||[]).map(String)); // ของแลกชนิดผูกตลาด — ขายไม่ได้เลย → มูลค่าคาดการณ์ = 0
      const spent=buys.reduce((s,m)=>s+(m.spent||0),0)+cb.reduce((s,m)=>s+(m.paid||0),0);
      const mailKoen=(r.mail||[]).reduce((s,m)=>s+(m.koen||0),0);
      const nMail=(r.mail||[]).reduce((s,m)=>s+m.mails,0);
      const expectSum=buys.reduce((s,m)=>s+(m.expect||0),0)+cb.reduce((s,m)=>s+(boundSet.has(String(m.item))?0:(m.sellAt||0)),0);
      const npcGot=cs.reduce((s,m)=>s+(m.via==='npc'?(m.value||0):0),0);
      // ของที่ซื้อเข้าคิว pending-sell (cb ทุกชิ้น) = จะลงขายรอบหน้า — ทำให้ "ซื้อ"↔"ลงขาย" สัมพันธ์กัน
      const csMkt=cs.filter(m=>m.via!=='npc').length,csNpc=cs.length-csMkt;
      totBuy+=buys.length+cb.length;totSell+=sells+csMkt;totNpcN+=csNpc;totSpent+=spent;totKoen+=mailKoen;totNpc+=npcGot;totExpect+=expectSum;
      // ตารางรายการ — "ลงขาย" คือสร้างรายการตลาด ไม่ใช่ได้รับเงินแล้ว
      const lines=[];
      for(const m of cb)lines.push({t:'b',ic:ico(m.item),n:nm(m.item),q:m.qty||1,c:m.paid||0,v:boundSet.has(String(m.item))?0:(m.sellAt||0)*(m.qty||1),bound:boundSet.has(String(m.item))});
      for(const m of r.market||[])if(m.bought)lines.push({t:'b',ic:ico(m.item),n:nm(m.item),q:m.bought,c:m.spent||0,v:m.expect||0});
      for(const m of cs)lines.push({t:'s',ic:ico(m.item),n:nm(m.item)+(m.lots?' <span class="mut">'+m.lots+'ล็อต</span>':''),tag:m.liq?'เคลียร์คลัง':m.via==='npc'?'ขาย NPC':'ลงตลาด',via:m.liq?(m.via==='npc'?'NPC':'ตลาด')+' — ของเก่าในคลัง':m.via==='npc'?'NPC':'ตลาด',q:m.qty||1,c:m.cost||0,v:m.value??(m.price||0)*(m.qty||1)});
      for(const m of r.sell||[])if(m.listed)lines.push({t:'s',ic:ico(m.item),n:nm(m.item),q:m.listed,v:(m.price||0)*m.listed});
      for(const m of r.autoSell||[])if(m.price)lines.push({t:'s',ic:ico(m.item),n:nm(m.item),q:m.count,v:(m.price||0)*(m.count||0)});
      const tbl=lines.length?'<table class="resTable"><thead><tr><th>#</th><th>สถานะ</th><th>รายการ</th><th>จำนวน</th><th>ช่องทาง</th><th>ต้นทุน</th><th>ราคาขาย</th><th>กำไร</th></tr></thead><tbody>'+
        lines.map((l,li)=>{
          const p=l.c?l.v-l.c:0;
          const via=l.t==='b'?'แลกกับสายข่าว':(l.via||'ตลาด');
          return '<tr><td class="r mut">'+(li+1)+'</td>'+
            '<td>'+(l.t==='b'?(l.bound?'<span class="tg tg-s" style="color:var(--bad)">ผูก—ขายไม่ได้</span>':'<span class="tg tg-b">ได้มา</span>'):'<span class="tg tg-s">'+(l.tag||'ลงตลาด')+'</span>')+'</td>'+
            '<td>'+(l.ic||'')+'<span class="inm">'+l.n+'</span></td>'+
            '<td class="r">'+l.q+'</td>'+
            '<td><span class="mut">'+via+'</span></td>'+
            '<td class="r">'+(l.c?l.c.toLocaleString():'<span class="mut">—</span>')+'</td>'+
            '<td class="r">'+(l.v?l.v.toLocaleString():'<span class="mut">—</span>')+'</td>'+
            '<td class="r">'+(l.c?(p!==0?'<span class="'+(p>0?'ok':'bad')+'">'+(p>0?'+':'')+p.toLocaleString()+'</span>':'<span class="mut">0</span>'):'<span class="mut">—</span>')+'</td></tr>';
        }).join('')+'</tbody></table>':'';
      const status=r.stopped?pill('p-warn','หยุด'):r.error?pill('p-bad',esc(r.error.slice(0,40))):r.contacts?.skip?pill('p-warn','ข้าม — '+esc(r.contacts.skip)):pill('p-ok','สำเร็จ');
      return '<div class="resRow"><div class="resTop">'+
        '<span class="num">'+(i+1)+'</span><b>'+esc(e)+'</b>'+status+
        '<span class="spacer"></span>'+
        '<span class="stat">checkin <b class="'+(r.dailyComplete?'c-ok':'')+'">'+(r.dailyComplete?'✓':'—')+'</b></span>'+
        '<span class="stat">เมล <b>'+nMail+'</b>'+(mailKoen?' <b class="c-gold">+'+mailKoen.toLocaleString()+'k</b>':'')+'</span>'+
        (r.contacts?.skip?'<span class="stat" style="color:var(--warn)">'+esc(r.contacts.skip)+'</span>':'')+
        '<span class="stat">ซื้อ/แลก <b class="c-acc">'+(buys.length+cb.length)+'</b></span>'+
        '<span class="stat">ลงตลาด <b class="c-ok">'+(sells+csMkt)+'</b></span>'+
        '<span class="stat">ขาย NPC <b class="c-npc">'+csNpc+'</b></span>'+
        '<span class="stat">ใช้ <b class="c-warn">'+(spent?spent.toLocaleString()+'k':'—')+'</b></span>'+
        '</div>'+tbl+'</div>';
    }).join('');
    const pf=totExpect-totSpent;
    $('results').innerHTML='<div class="resSum">'+
      '<span class="rs"><i class="dot" style="background:var(--acc)"></i>ซื้อ/แลกของ <b style="color:var(--acc)">'+totBuy+'</b> รายการ</span>'+
      '<span class="rs"><i class="dot" style="background:var(--ok)"></i>ลงขายในตลาด <b style="color:var(--ok)">'+totSell+'</b> รายการ</span>'+
      '<span class="rs"><i class="dot" style="background:var(--warn)"></i>ใช้จ่าย <b style="color:var(--warn)">'+totSpent.toLocaleString()+'</b> koen</span>'+
      (totExpect?'<span class="rs"><i class="dot" style="background:#7fd4ff"></i>จะขายได้ ~<b style="color:#7fd4ff">'+totExpect.toLocaleString()+'</b> koen</span>'+
        '<span class="rs"><i class="dot" style="background:'+(pf>=0?'var(--ok)':'var(--bad)')+'"></i>กำไรคาด ~<b style="color:'+(pf>=0?'var(--ok)':'var(--bad)')+'">'+(pf>=0?'+':'')+pf.toLocaleString()+'</b></span>':'')+
      (totNpc?'<span class="rs"><i class="dot" style="background:#7fd4ff"></i>ขายให้ NPC '+totNpcN+' รายการ ได้ <b style="color:#7fd4ff">+'+totNpc.toLocaleString()+'</b> koen</span>':'')+
      (totKoen?'<span class="rs"><i class="dot" style="background:#c792ea"></i>เงินจากเมล <b style="color:#c792ea">+'+totKoen.toLocaleString()+'</b></span>':'')+
      '</div>'+rows;
  }
  renderScan();
  // อย่าทับ input ขณะผู้ใช้กำลังพิมพ์อยู่
  const ae=document.activeElement;
  if(ae&&(ae.tagName==='INPUT'||ae.tagName==='TEXTAREA'))return;
  renderForms();
}
function renderForms(){
  const c=S.config;
  if(!accDirty)$('accounts').value=c.accounts.map(a=>a.email+','+a.password).join('\\n');
  if($('delayMs'))$('delayMs').value=c.settings.delayMs;
  $('marginPct').value=c.settings.marginPct??10;
  $('sellUnder').value=c.settings.sellUnder??1;
  if($('setAuto'))$('setAuto').checked=c.settings.auto!==false;
  if($('autoSellInv'))$('autoSellInv').checked=c.settings.autoSellInv!==false;

  if($('sellAtLoss'))$('sellAtLoss').checked=c.settings.sellAtLoss!==false;
  $('contactsOnly').value=(c.settings.contactsOnly||[]).join(',');
  $('contactsStack').value=c.settings.contactsStackSize||'';
  $('autoBudget').value=c.settings.autoBudget??30000;
  if($('setLoop'))$('setLoop').checked=!!c.settings.loop;
  if($('loopWaitMin'))$('loopWaitMin').value=c.settings.loopWaitMin??10;
  $('itemList').innerHTML=ITEMS.map(x=>'<option value="'+x.id+'">'+esc(iName(x))+' — '+esc(x.cat)+'</option>').join('')+
    c.catalog.map(x=>'<option value="'+esc(x.id)+'">'+esc(iName(x))+(x.cat?' — '+esc(x.cat):'')+'</option>').join('');
  if(!$('catSel').options.length){CATS=[...new Set(ITEMS.map(x=>x.group))];$('catSel').innerHTML='<option value="">ทุกหมวด ('+ITEMS.length+')</option>'+CATS.map(g=>'<option value="'+g+'">'+g+' ('+ITEMS.filter(x=>x.group===g).length+')</option>').join('');renderCat()}
  $('buyBody').innerHTML=c.buyRules.map((r,i)=>'<tr>'+
    '<td>'+itemInput('buy',i,r.item)+'<div class="mut small">'+catName(r.item)+'</div></td>'+
    '<td><input type="number" value="'+(r.maxBuy??'')+'" onchange="editRule(\\'buy\\','+i+',\\'maxBuy\\',this.value)"></td>'+
    '<td><input type="number" value="'+(r.qty??1)+'" onchange="editRule(\\'buy\\','+i+',\\'qty\\',this.value)"></td>'+
    '<td><input type="number" placeholder="%" value="'+(r.profitPct??'')+'" onchange="editRule(\\'buy\\','+i+',\\'profitPct\\',this.value)"></td>'+
    '<td class="row"><button class="ghost" title="ดูราคาสด" onclick="probe('+i+')">฿</button><button class="ghost" onclick="delRule(\\'buy\\','+i+')">×</button><div class="probeRes" id="pr'+i+'"></div></td></tr>').join('');
  $('sellBody').innerHTML=c.sellRules.map((r,i)=>'<tr>'+
    '<td>'+itemInput('sell',i,r.item)+'<div class="mut small">'+catName(r.item)+'</div></td>'+
    '<td><input type="number" value="'+(r.price??'')+'" onchange="editRule(\\'sell\\','+i+',\\'price\\',this.value)"></td>'+
    '<td><input type="number" value="'+(r.qty??1)+'" onchange="editRule(\\'sell\\','+i+',\\'qty\\',this.value)"></td>'+
    '<td><button class="ghost" onclick="delRule(\\'sell\\','+i+')">×</button></td></tr>').join('');
}
function editRule(kind,i,k,v){const arr=kind==='buy'?S.config.buyRules:S.config.sellRules;
  if(k==='label')arr[i][k]=v;else arr[i][k]=v===''?undefined:(k==='item'?(isNaN(Number(v))?v:Number(v)):Number(v));
  saveAll(true).then(refresh)}
function addRule(kind){(kind==='buy'?S.config.buyRules:S.config.sellRules).push(kind==='buy'?{item:'',qty:1}:{item:'',qty:1});saveAll(true).then(refresh)}
function delRule(kind,i){(kind==='buy'?S.config.buyRules:S.config.sellRules).splice(i,1);saveAll()}
async function probe(i){const item=S.config.buyRules[i].item;if(!item)return alert('ใส่ item id ก่อน');
  $('pr'+i).textContent='…';const r=await api('probe','POST',{item});
  $('pr'+i).textContent=r.error?('err: '+r.error):(r.cheapest!=null?('ถูกสุด '+r.cheapest+' ('+r.listings+' รายการ)'):'ไม่มีของขาย');
  if(!r.error&&r.book)$('pr'+i).textContent+=' · '+r.book.map(b=>b.price+'×'+b.qty).join(', ')}
$('accFile').addEventListener('change',e=>{const f=e.target.files[0];if(!f)return;const r=new FileReader();r.onload=async()=>{$('accounts').value=r.result;await saveAccounts();$('accInfo').textContent='อัปโหลดแล้ว ✓'};r.readAsText(f)});
async function saveAccounts(){const r=await api('config','POST',{accountsText:$('accounts').value});
  if(r.error){$('accInfo').textContent='บันทึกไม่ได้: '+r.error;$('accInfo').style.color='var(--bad)';return}
  accDirty=false;$('accInfo').style.color='var(--ok)';$('accInfo').textContent='บันทึกแล้ว ✓ '+(new Date().toLocaleTimeString('th-TH'));refresh()}
async function saveAll(quiet){const c=S.config;if($('delayMs'))c.settings.delayMs=Number($('delayMs').value)||3000;
  c.settings.marginPct=Number($('marginPct').value)||10;c.settings.sellUnder=Number($('sellUnder').value)||1;
  if($('setAuto'))c.settings.auto=$('setAuto').checked;
  if($('autoSellInv'))c.settings.autoSellInv=$('autoSellInv').checked;
  if($('sellAtLoss'))c.settings.sellAtLoss=$('sellAtLoss').checked;
  c.settings.contacts=true;
  c.settings.contactsOnly=$('contactsOnly').value.split(',').map(s=>+s.trim()).filter(Boolean);
  c.settings.contactsStackSize=+$('contactsStack').value||0;
  c.settings.autoBudget=Number($('autoBudget').value)||30000;
  if($('setLoop'))c.settings.loop=$('setLoop').checked;if($('loopWaitMin'))c.settings.loopWaitMin=Number($('loopWaitMin').value)||10;
  c.settings.sellUnder=Number($('sellUnder').value)||1;
  await api('config','POST',c);
  const st=$('savedTag');if(st){st.textContent='บันทึกแล้ว ✓ '+(new Date().toLocaleTimeString('th-TH'));st.style.color='var(--ok)';}
  if(!quiet)refresh()}
async function startRun(){await saveAll(true);
  if(!S.config.settings.auto&&!S.config.settings.contacts&&!S.config.buyRules.length&&!S.config.sellRules.length&&!confirm('ไม่มีกฎซื้อ/ขายเลย และไม่ได้เปิดโหมด Auto — จะทำแค่ login+checkin+เก็บเงิน+logout ทุกบัญชี เริ่มเลย?'))return;
  await api('start','POST');refresh()}
async function stopRun(){await api('stop','POST')}
async function clearLog(){await api('clearlog','POST');refresh()}
function copyLog(btn){const t=S.log.join('\\n');const done=()=>{btn.textContent='คัดลอกแล้ว';setTimeout(()=>btn.textContent='คัดลอก',1500)};
  if(navigator.clipboard?.writeText)navigator.clipboard.writeText(t).then(done,()=>fallback());else fallback();
  function fallback(){const ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.appendChild(ta);ta.select();try{document.execCommand('copy')}catch{}ta.remove();done()}}
async function refresh(){S=await api('state');render()}
async function init(){ITEMS=await api('items');await refresh();renderCat()}
init();setInterval(refresh,2500);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const send = (code, data, type = 'application/json') => {
    res.writeHead(code, { 'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  };
  if (u.pathname === '/') return send(200, PAGE, 'text/html');
  const body = await new Promise((r) => { let d = ''; req.on('data', (c) => d += c); req.on('end', () => r(d)); });
  const json = () => { try { return JSON.parse(body); } catch { return {}; } };

  if (u.pathname === '/api/state') {
    const noMktReward = [], noMktInst = []; // ชนิด/ชิ้นที่พิสูจน์ว่าผูกตลาด (ขายไม่ได้ทั้งตลาด+NPC) → ผลลัพธ์แสดงมูลค่า 0
    try { noMktReward.push(...JSON.parse(fs.readFileSync(path.join(baseDir, 'no-market-reward.json'), 'utf8'))); } catch {}
    try { noMktInst.push(...JSON.parse(fs.readFileSync(path.join(baseDir, 'no-market-inst.json'), 'utf8'))); } catch {}
    return send(200, { ...state, items: undefined, noMktReward, noMktInst });
  }
  if (u.pathname === '/api/items') return send(200, state.items || []);
  if (u.pathname === '/api/config' && req.method === 'POST') {
    const b = json();
    if (typeof b.accountsText === 'string') {
      try { state.config.accounts = parseAccounts(b.accountsText); }
      catch (e) { return send(400, { error: 'parse accounts: ' + e.message }); }
    }
    if (Array.isArray(b.accounts)) state.config.accounts = b.accounts;
    if (Array.isArray(b.buyRules)) state.config.buyRules = b.buyRules;
    if (Array.isArray(b.sellRules)) state.config.sellRules = b.sellRules;
    if (Array.isArray(b.catalog)) state.config.catalog = b.catalog;
    if (b.settings) Object.assign(state.config.settings, b.settings);
    saveConfig();
    return send(200, { ok: true });
  }
  if (u.pathname === '/api/probe' && req.method === 'POST') {
    if (state.running || state.probing) return send(409, { error: 'ระบบกำลังทำงาน' });
    const item = json().item;
    if (!item) return send(400, { error: 'need item' });
    state.probing = true;
    try { return send(200, await probeMarket(Number(item))); }
    catch (e) { return send(200, { error: e.message }); }
    finally { state.probing = false; try { closeCaptcha(); } catch {} }
  }
  if (u.pathname === '/api/scan' && req.method === 'POST') {
    if (state.running || state.probing || state.scan?.running) return send(409, { error: 'ระบบกำลังทำงานอยู่' });
    scanMarket(json().group || '').catch((e) => {
      state.scan.error = e.message; state.scan.running = false; pushLog('[scan] ' + e.message);
    });
    return send(200, { ok: true });
  }
  if (u.pathname === '/api/scanstop' && req.method === 'POST') {
    state.scan.stop = true;
    return send(200, { ok: true });
  }
  if (u.pathname === '/api/start' && req.method === 'POST') {
    if (state.running) return send(409, { error: 'กำลังทำงานอยู่' });
    if (!state.config.accounts.length) return send(400, { error: 'ยังไม่มีบัญชี' });
    runBatch().catch((e) => { pushLog('batch error: ' + e.message); state.running = false; });
    return send(200, { ok: true });
  }
  if (u.pathname === '/api/stop' && req.method === 'POST') {
    state.stopRequested = true;
    pushLog('ได้รับคำสั่งหยุด — จะหยุดหลังจบ action ปัจจุบัน');
    try { closeCaptcha(); } catch {}   // ปิดหน้าต่าง captcha ถ้าค้างอยู่
    return send(200, { ok: true });
  }
  if (u.pathname === '/api/clearlog' && req.method === 'POST') {
    state.log = [];
    state.results = {};
    return send(200, { ok: true });
  }
  send(404, { error: 'not found' });
});

loadConfig();
server.listen(PORT, () => console.log(`dashboard → http://localhost:${PORT}`));
