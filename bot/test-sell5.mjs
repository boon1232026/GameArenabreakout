import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, decodeBuyStackRes, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const ITEM = 408080002;

const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
console.log('book:', J(book.slice(0,4)));
await conn.request(0x80000d5, Wire.concat(Wire.integer(1, ITEM), Wire.integer(2, 0)), 8000).catch(()=>{});
const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, book[0].price + 1), 15000);
await new Promise(r=>setTimeout(r,1500));
let inst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e1 = [...Wire.fields(f.bytes)].find(t=>t.number===1&&t.wire===2);
    if (!e1) continue;
    const idf = [...Wire.fields(e1.bytes)].find(t=>t.number===1&&t.wire===2);
    if (!idf) continue;
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) { inst = Wire.number(il,2); console.log('real inst:', String(inst)); }
  }
}
if (!inst) { console.log('no inst — จบ'); process.exit(1); }

const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price)[0].price;
const sellAt = low;   // ขายที่ราคา low เดียวกัน → เช็ก qty เพิ่ม
const before = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM && l.price === sellAt)[0];
console.log(`sell @${sellAt} (level qty ก่อน=${before?.qty})`);
try {
  const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([{ instanceId: inst, count: 1 }], ITEM, sellAt, low), 15000);
  console.log('sell res:', res.toString('hex'), '→ code', String(checkSellRes(res)));
} catch(e){ console.log('sell err:', e.message); process.exit(1); }
await new Promise(r=>setTimeout(r,1500));
const after = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
console.log('book หลัง:', J(after.slice(0,4)));
conn.close(); process.exit(0);
