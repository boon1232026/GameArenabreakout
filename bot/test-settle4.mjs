import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
// ไม่ settle → ลองขาย 408070003 (ของซื้อค้างจากรอบก่อน)
const targets = [408070003, 408070010, 408080002];
const before = (conn.inventory||[]).filter(x=>targets.includes(x.item));
for (const x of before) {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(x.item), 12000))
    .filter(l=>l.item===x.item).sort((a,b)=>a.price-b.price)[0]?.price;
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], x.item, low, low), 10000);
    console.log(`ก่อน settle ${x.item}: ✓ SOLD @${low}`);
  } catch(e){ console.log(`ก่อน settle ${x.item}: ${e.message.slice(0,40)}`); }
}
// settle แล้วลองอีกที
await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 10000);
console.log('— settle แล้ว —');
for (const x of before) {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(x.item), 12000))
    .filter(l=>l.item===x.item).sort((a,b)=>a.price-b.price)[0]?.price;
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], x.item, low, low), 10000);
    console.log(`หลัง settle ${x.item}: ✓ SOLD @${low}`);
  } catch(e){ console.log(`หลัง settle ${x.item}: ${e.message.slice(0,40)}`); }
}
conn.close(); process.exit(0);
