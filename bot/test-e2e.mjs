import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, decodePushItems, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 408050001;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price);
const low = book[0]?.price, next = book.find(l=>l.price>low)?.price;
console.log(`book: low=${low} next=${next}`);
const sellAt = next - 1;  // ตัดใต้ระดับถัดไป
const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
await new Promise(r=>setTimeout(r,1500));
const fresh = conn.pushes.slice(mark).flatMap(p=>{try{return decodePushItems(p.payload)}catch{return[]}})
  .filter(x=>x.op===1 && x.item===ITEM);
console.log('fresh:', fresh.map(x=>`${x.item}@${String(x.instanceId).slice(-8)} c?`).join(' | '));
// settle!
await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 10000);
for (const x of fresh) {
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], ITEM, sellAt, low), 12000);
    console.log(`✓✓ SOLD item=${ITEM} @${sellAt}`);
  } catch(e){ console.log('sell:', e.message.slice(0,50)); }
}
// ยืนยันใน ORDER_DETAIL
const det = await conn.request(0x8f20033, Buffer.from([0x08,0x01]), 12000);
const orders = [];
for (const f of Wire.fields(det)) if (f.number===1 && f.wire===2) {
  const e=[...Wire.fields(f.bytes)];
  orders.push(`item=${Wire.number(e,11)} @${Wire.number(e,2)} id=${String(Wire.number(e,10)).slice(-8)}`);
}
console.log('ORDER_DETAIL:', orders.join(' | ') || '(ว่าง)');
conn.close(); process.exit(0);
