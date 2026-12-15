import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const ITEM = 408080002;

const orderIds = async () => {
  const oids = [];
  for (const f of Wire.fields(await conn.request(0x8f20033, Buffer.alloc(0), 15000))) {
    if (f.number === 2 && f.wire === 2) {
      const fs = [...Wire.fields(f.bytes)];
      oids.push({ oid: fs.find(x=>x.number===10)?.value, item: fs.find(x=>x.number===11)?.value, price: fs.find(x=>x.number===2)?.value });
    }
  }
  return oids;
};
console.log('orders ก่อน:', J(await orderIds()));

const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
const low = book[0].price;
console.log('book low:', low);
await conn.request(0x80000d5, Wire.concat(Wire.integer(1, ITEM), Wire.integer(2, 0)), 8000).catch(()=>{});
const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 1), 15000);
await new Promise(r=>setTimeout(r,1500));
let inst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e1 = [...Wire.fields(f.bytes)].find(t=>t.number===1&&t.wire===2);
    const idf = e1 && [...Wire.fields(e1.bytes)].find(t=>t.number===1&&t.wire===2);
    if (!idf) continue;
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) inst = Wire.number(il,2);
  }
}
console.log('inst:', String(inst));
const sellAt = low + 500;   // ตั้งแพงกว่า low เพื่อไม่ให้ขายออกทันที — ต้องเห็นใน ORDER_DETAIL
try {
  const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([{ instanceId: inst, count: 1 }], ITEM, sellAt, low), 15000);
  console.log('sell res:', res.toString('hex').slice(0,80), 'code:', String(checkSellRes(res)));
} catch(e){ console.log('sell err:', e.message); }
await new Promise(r=>setTimeout(r,1000));
console.log('orders หลัง:', J(await orderIds()));
conn.close(); process.exit(0);
