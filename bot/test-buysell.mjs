import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password, ...rest] = process.argv.slice(2);
const ITEM = Number(rest[0] || 408050003), SELL_PRICE = Number(rest[1] || 0);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price);
const low = book[0]?.price;
console.log('book low:', low, '| levels:', book.slice(0,3).map(l=>`${l.qty}@${l.price}`).join(', '));

// ซื้อ → หา instId จริงจาก op=1 push
const mark = conn.pushes.length;
const res = await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
await new Promise(r=>setTimeout(r,1500));
let realInst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = [...Wire.fields(f.bytes)];
    if (e.find(t=>t.number===2)?.value !== 1n) continue;   // op1 = add
    const idf = [...Wire.fields(e.find(t=>t.number===1&&t.wire===2).bytes)]
      .find(t=>t.number===1&&t.wire===2);
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) realInst = Wire.number(il,2);
  }
}
console.log('real instId:', String(realInst));

// ขายที่ราคาที่ระบุ หรือ low-1 (ตัดใต้ = ขายไว)
const ask = SELL_PRICE || low;
try {
  const sres = await conn.request(CMD.MARKET_SELL,
    marketSellPayload([{instanceId: realInst, count: 1}], ITEM, low, ask), 12000);
  console.log(`✓✓ SOLD @${ask} — code=${String(checkSellRes(sres))}`);
} catch(e){ console.log('sell fail:', e.message.slice(0,50)); }
// ยืนยันออเดอร์ใน ORDER_DETAIL
const det = await conn.request(0x8f20033, Buffer.from([0x08,0x01]), 12000);
const detItems = [];
for (const f of Wire.fields(det)) if (f.number===1 && f.wire===2) {
  const e=[...Wire.fields(f.bytes)];
  detItems.push(`${Wire.number(e,11)}@${Wire.number(e,2)}`);
}
console.log('ORDER_DETAIL:', detItems.join(', ') || '(empty)');
conn.close(); process.exit(0);
