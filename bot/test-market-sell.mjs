// ทดสอบ MARKET_SELL: ของดิคที่โดน -81204 vs ของอื่นในคลัง (control) vs ยิง 0x8f20027 staging ก่อน
// usage: node bot/test-market-sell.mjs <email> <password>
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, marketSellPayload, marketBookPayload, checkSellRes, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
c.onLog = (m) => console.log(m);

let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) {
  console.log('[captcha] เปิด browser ให้กด…');
  acc = await c.accountLogin(email, password, await solveCaptcha());
}
if (acc.ret !== 0) { console.log('login fail', JSON.stringify(acc).slice(0, 300)); process.exit(1); }
const game = await c.gameLogin(acc, email);
if (game.ret !== 0) { console.log('game login fail', game.ret); process.exit(1); }
await c.openLobby(game);
console.log('=== lobby in ===');

const npcT = await c.npcPriceTable().catch(() => new Map());
const inv = (c.connection?.inventory || []).filter((i) => i.col !== undefined);
console.log(`inventory: ${inv.length} grid items`);

const PEND_ITEMS = [201060114, 201050069, 201100017, 202100002];

async function trySell(x, tag, stageFirst = false) {
  const ref = npcT.get(x.item)?.ref || 0;
  const px = ref ? Math.floor(ref * 0.9) : 1000;
  try {
    if (stageFirst) {
      // 0x8f20027 — เลือกของเข้าฝั่งขาย (format เดา: {f1:instId} หรือ flat instIds)
      const r27 = await c.requestWithReconnect(0x8f20027,
        Wire.concat(Wire.integer(1, x.instanceId), Wire.integer(2, 0), Wire.integer(3, MARKET_KIND)));
      console.log(`   stage res: ${r27.toString('hex').slice(0, 120)}`);
    }
    try { await c.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(x.item, x.dur || 0)); } catch {}
    const res = await c.requestWithReconnect(CMD.MARKET_SELL,
      marketSellPayload([x], x.item, px, x.dur || 0, ref));
    checkSellRes(res);
    console.log(`✅ ${tag} item=${x.item} inst=${x.instanceId} @${px} → ลงขายสำเร็จ! res=${res.toString('hex').slice(0, 60)}`);
    return true;
  } catch (e) {
    console.log(`❌ ${tag} item=${x.item} inst=${x.instanceId} @${px} → ${e.message}`);
    return false;
  }
}

// 1) ของดิคที่โดนปฏิเสธ
for (const itemId of PEND_ITEMS) {
  const x = inv.find((i) => i.item === itemId);
  if (x) await trySell(x, 'PEND');
  else console.log(`— item=${itemId} ไม่อยู่ในคลัง`);
}

// 2) control: ลองของทุกประเภทในคลัง (หมวด itemId) — หาอันที่ขายผ่านจริง
const seen = new Set(PEND_ITEMS.map(String));
const groups = {};
for (const i of inv) {
  if (i.item === MARKET_KIND || PEND_ITEMS.includes(i.item)) continue;
  const g = String(i.item).slice(0, 4);
  if (!groups[g]) groups[g] = i;
}
for (const [g, x] of Object.entries(groups).slice(0, 10)) {
  if (seen.has(String(x.item))) continue;
  await trySell(x, `GRP${g}`);
}

// 3) price sweep: ไอเทมเดียวกันหลายราคา — ตัดปัญหา price band
const test1 = inv.find((i) => i.item === 201100017);
if (test1) {
  const ref = npcT.get(test1.item)?.ref || 0;
  for (const mult of [1.0, 0.95, 0.9, 0.5, 2.0]) {
    const px = Math.max(1, Math.round(ref * mult));
    try {
      try { await c.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(test1.item, test1.dur || 0)); } catch {}
      const res = await c.requestWithReconnect(CMD.MARKET_SELL,
        marketSellPayload([test1], test1.item, px, test1.dur || 0, ref));
      checkSellRes(res);
      console.log(`✅ SWEEP ${test1.item} @${px} (${mult}×ref) → ผ่าน!`);
      break;
    } catch (e) { console.log(`❌ SWEEP ${test1.item} @${px} (${mult}×ref) → ${e.message}`); }
  }
}

process.exit(0);
