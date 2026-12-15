import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, decodePushItems, marketBookPayload, marketBuyStackPayload, marketSellPayload, marketSellStackPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 202130002;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
// หา instId ของ 202130002 ในคลัง (ซื้อมาแล้ว)
let inst = (conn.inventory||[]).find(x=>x.item===ITEM)?.instanceId;
console.log('inventory inst:', String(inst));
if (!inst) {
  // ซื้อใหม่จากตลาด
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
    .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
  await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low+5), 15000);
  await new Promise(r=>setTimeout(r,1500));
  const f = (conn.allPushes||conn.pushes).flatMap(p=>{try{return p.message===0x8100001?decodePushItems(p.payload):[]}catch{return[]}})
    .find(x=>x.op===1&&x.item===ITEM);
  inst = f?.instanceId;
  console.log('bought inst:', String(inst));
  await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 10000);
}
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
console.log('market low:', low);
// ทดสอบทั้ง 2 opcode หลายราคา
for (const [tag,fn] of [
  ['SELL@low', ()=>marketSellPayload([{instanceId:inst,count:1}], ITEM, low, low)],
  ['SELL@low+1', ()=>marketSellPayload([{instanceId:inst,count:1}], ITEM, low+1, low)],
  ['STACK@low qty1', ()=>marketSellStackPayload(inst, ITEM, 1, low, 1, 1, low)],
  ['STACK@low+5 qty1', ()=>marketSellStackPayload(inst, ITEM, 1, low+5, 1, 1, low)],
]) {
  try {
    const res = await conn.request(tag.startsWith('STACK')?CMD.MARKET_SELL_STACK:CMD.MARKET_SELL, fn(), 10000);
    console.log(`${tag}: ✓ ${String(checkSellRes(res))}`);
    break;
  } catch(e){ console.log(`${tag}: ${e.message.slice(0,45)}`); }
}
conn.close(); process.exit(0);
