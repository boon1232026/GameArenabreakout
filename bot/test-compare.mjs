import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, decodePushItems, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 202130002;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
console.log('low:', low);
// ซื้อจากตลาด
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low+5), 15000);
await new Promise(r=>setTimeout(r,1500));
const fresh = (conn.allPushes||conn.pushes).flatMap(p=>{try{return p.message===0x8100001?decodePushItems(p.payload):[]}catch{return[]}})
  .filter(x=>x.op===1&&x.item===ITEM);
console.log('fresh:', fresh.map(x=>`${x.item}@${String(x.instanceId).slice(-8)}x${x.count}`).join('|'));
await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 10000);
for (const x of fresh) {
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], ITEM, low, low), 10000);
    console.log(`✓ SOLD ${ITEM} @${low}`);
  } catch(e){ console.log(`${ITEM}: ${e.message.slice(0,45)}`); }
}
// เทียบกับ instId เก่าจาก contact buy (ที่ -89112)
const old = (conn.inventory||[]).find(x=>x.item===ITEM);
if (old) {
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([old], ITEM, low, low), 10000);
    console.log(`✓ SOLD old inst @${low}`);
  } catch(e){ console.log(`old inst: ${e.message.slice(0,45)}`); }
}
conn.close(); process.exit(0);
