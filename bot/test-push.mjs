import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, decodeBuyStackRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);

// dump f2 entries เต็มของ push: item/id/count + op + container
const full = (buf) => {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const entry = [...Wire.fields(f.bytes)];
    const e1 = entry.find(t=>t.number===1 && t.wire===2);
    const op = entry.find(t=>t.number===2)?.value;
    if (!e1) continue;
    const idm = [...Wire.fields(e1.bytes)];
    const idf = idm.find(t=>t.number===1 && t.wire===2);
    const meta = idm.find(t=>t.number===2 && t.wire===2);
    let cont = null;
    if (meta) { const mf=[...Wire.fields(meta.bytes)]; const c5=mf.find(t=>t.number===5&&t.wire===2);
      if (c5) { const cf=[...Wire.fields(c5.bytes)]; cont = cf.map(x=>`f${x.number}:${x.value}`).join(','); } }
    if (idf) { const il=[...Wire.fields(idf.bytes)]; out.push({ item:String(Wire.number(il,1)), inst:String(Wire.number(il,2)), count:String(Wire.number(il,3,1n)), op:String(op), cont }); }
  }
  return out;
};

// koen ก่อนซื้อ
const koen = (conn.inventory||[]).filter(x=>x.item===403010001).reduce((s,x)=>s+Number(x.count),0);
console.log('KOEN =', koen);

const ITEM = 408080002;
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
console.log('book low:', book[0]?.price);

// จำลอง real client: ดูสินค้าก่อน (0x80000d5) แล้วซื้อ
try { await conn.request(0x80000d5, Wire.concat(Wire.integer(1, ITEM), Wire.integer(2, 0)), 8000); console.log('0x80000d5 ok'); } catch(e){ console.log('0x80000d5:', e.message.slice(0,50)); }

const mark = conn.pushes.length;
const res = decodeBuyStackRes(await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, book[0].price + 1), 15000));
console.log('buy res:', J(res));
await new Promise(r=>setTimeout(r,1500));
for (const p of conn.pushes.slice(mark)) {
  console.log(`push 0x${p.message.toString(16)}:`, J(full(p.payload)));
}
conn.close(); process.exit(0);
