// dump ร้านสายข่าว: แสดงของที่ขายด้วยเงินสด (ผูก→ขายตลาดไม่ได้) vs ของแลก (unbound→ขายตลาดได้)
// usage: node bot/dump-dick.mjs <email> <password> [cid]
import * as Wire from './wire.mjs';
import fs from 'node:fs';
import {
  ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload,
  decodeBatchBook, marketBatchBookPayload, vendorUnitPrice, MARKET_KIND,
} from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password, cidArg] = process.argv.slice(2);
const items = new Map(JSON.parse(fs.readFileSync('bot/items.json', 'utf8')).map((i) => [i.id, i]));
const nm = (id) => items.get(id)?.nameTh || items.get(id)?.name || `#${id}`;
const noMkt = new Set(JSON.parse(fs.readFileSync('bot/no-market.json', 'utf8')));

const c = new ArenaClient();
c.onLog = () => {};
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha] เปิด browser…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail', JSON.stringify(acc).slice(0, 300)); process.exit(1); }
const game = await c.gameLogin(acc, email);
if (game.ret !== 0) { console.log('game login fail', game.ret); process.exit(1); }
await c.openLobby(game);

const npcT = await c.npcPriceTable().catch(() => new Map());
const NAMES = { 3: 'ดิค วินสัน', 6: 'สายข่าวกระสุน', 7: 'เอวิต้า', 9: 'สายข่าวเกียร์', 101: 'สายข่าวพรีเมียม' };
const want = cidArg ? [Number(cidArg)] : decodeContactList(await c.requestWithReconnect(CMD.CONTACT_LIST, Buffer.alloc(0)));
const cash = [], barter = [];
for (const cid of want) {
  try { await c.requestWithReconnect(CMD.CONTACT_GET_ITEMS, Wire.integer(1, cid)); } catch {}
  for (const tab of [0, 1]) {
    let entries = [];
    try { entries = decodeContactShop(await c.requestWithReconnect(CMD.CONTACT_SHOP, contactShopPayload(cid, tab))); } catch { continue; }
    for (const e of entries) {
      if (!e.item) continue;
      const koen = e.costs.find((x) => x.item === MARKET_KIND);
      if (koen && e.costs.length === 1) cash.push({ cid, item: e.item, qty: e.itemQty || 1, price: koen.qty, exp: e.expiry });
      else if (e.costs.length) barter.push({ cid, item: e.item, qty: e.itemQty || 1, costs: e.costs, exp: e.expiry });
    }
  }
}

// ราคาตลาดถูกสุดของทุก item ที่เกี่ยว (ของแลก + วัตถุดิบ)
const ids = [...new Set([...barter.flatMap((b) => [b.item, ...b.costs.map((x) => x.item)]), ...cash.map((o) => o.item)])].filter((i) => i !== MARKET_KIND);
const books = new Map();
for (let i = 0; i < ids.length; i += 25) {
  try {
    const p = decodeBatchBook(await c.requestWithReconnect(CMD.MARKET_BATCH_BOOK, marketBatchBookPayload(ids.slice(i, i + 25))));
    for (const [k, v] of p) books.set(k, v);
  } catch {}
}
const low = (id) => books.get(id)?.levels?.[0]?.price || 0;

console.log(`\n===== ของแลก barter (${barter.length}) — unbound ขายตลาดได้ =====`);
barter.sort((a, b) => (low(b.item) * b.qty - b.costs.reduce((s, x) => s + (x.item === MARKET_KIND ? x.qty : low(x.item) * x.qty), 0))
  - (low(a.item) * a.qty - a.costs.reduce((s, x) => s + (x.item === MARKET_KIND ? x.qty : low(x.item) * x.qty), 0)));
for (const b of barter) {
  const cost = b.costs.map((x) => x.item === MARKET_KIND ? `${x.qty}k` : `${nm(x.item)}×${x.qty}`).join(' + ');
  const matVal = b.costs.reduce((s, x) => s + (x.item === MARKET_KIND ? x.qty : low(x.item) * x.qty), 0);
  const val = low(b.item) * b.qty;
  console.log(`  [${NAMES[b.cid] || b.cid}] ${nm(b.item)}×${b.qty} ← ${cost}  | ตลาด~${val} ทุน~${matVal} ${val > matVal ? `✅+${val - matVal}` : '—'}`);
}
console.log(`\n===== ข้อเสนอเงินสด (${cash.length}) — ผูก ขายได้แค่ NPC =====`);
cash.sort((a, b) => a.price - b.price);
for (const o of cash) {
  const vnd = vendorUnitPrice(npcT, o.item) * o.qty;
  const flag = noMkt.has(o.item) ? ' [blocklist]' : '';
  console.log(`  [${NAMES[o.cid] || o.cid}] ${nm(o.item)}×${o.qty} ราคา ${o.price} | NPC ${vnd} ${vnd > o.price ? `✅+${vnd - o.price}` : '—'}${flag}`);
}
process.exit(0);
