import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf, d=0) => {
  try { for (const f of Wire.fields(buf)) {
    if (f.wire === 2) { console.log(' '.repeat(d)+`f${f.number} {`); dump(f.bytes, d+2); console.log(' '.repeat(d)+'}'); }
    else console.log(' '.repeat(d)+`f${f.number} = ${f.value}`);
  } } catch(e){ console.log(' '.repeat(d)+'(raw '+buf.toString('hex').slice(0,80)+')'); }
};

// หา ingredient ที่ซื้อมา (อยู่ cont=0)
const st = (conn.inventory||[]).find(x => x.item === 408050012);
console.log('item:', st?.item, 'inst:', String(st?.instanceId), 'cont:', String(st?.container));

// ลองขายตรง (cont=0) → คาด -89120
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(st.item), 15000))
  .filter(l=>l.item===st.item).sort((a,b)=>a.price-b.price)[0]?.price;
try {
  await conn.request(CMD.MARKET_SELL, marketSellPayload([st], st.item, low, low), 12000);
  console.log('sell cont=0: OK?');
} catch(e){ console.log('sell cont=0:', e.message.slice(0,45)); }

// ย้ายไป container 7 (เหมือน capture: f2=instId, f3{item,qty,f4:{cont,slot}}, f1=0)
const moveReq = (inst, item, qty, cont, slot) => Wire.concat(
  Wire.integer(2, inst),
  Wire.blob(3, Wire.concat(Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,1),
    Wire.blob(4, Wire.concat(Wire.integer(1,cont), Wire.integer(2,slot))),
    Wire.integer(5,item), Wire.integer(6,qty))),
  Wire.integer(1, 0));
for (const dest of [7, 1]) {
  try {
    const r = await conn.request(0x8000014, moveReq(st.instanceId, st.item, 1, dest, 0), 10000);
    console.log(`move → cont ${dest}: ${r.length}B`, r.toString('hex').slice(0,60));
  } catch(e){ console.log(`move → cont ${dest}: ${e.message.slice(0,45)}`); }
}
// ขายอีกครั้งหลังย้าย
await new Promise(r=>setTimeout(r,1000));
try {
  const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([st], st.item, low, low), 12000);
  console.log(`sell หลังย้าย @${low}: code=${String(checkSellRes(res))} ← สำเร็จ!`);
} catch(e){ console.log('sell หลังย้าย:', e.message.slice(0,45)); }
conn.close(); process.exit(0);
