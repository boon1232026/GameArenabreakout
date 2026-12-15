import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders, decodeOrderBook, marketBookPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const pending = new Set(decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0),8000)).map(o=>o.item));
const cands = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n && x.col!==undefined && !pending.has(x.item));

for (const x0 of cands.slice(0,4)) {
  // ดึง orderbook จริงหาราคา
  let low = 0;
  try {
    const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(x0.item), 8000));
    low = book?.levels?.[0]?.price || 0;
  } catch(e){}
  if (!low) { console.log(`${x0.item}: ไม่มีตลาด`); continue; }
  const price = low - 1;
  console.log(`${x0.item}: mktLow=${low} → sell @${price}`);
  const inst = Wire.blob(5, Wire.concat(Wire.integer(1,0), Wire.integer(2,x0.instanceId), Wire.integer(3,1)));
  const inner = Wire.concat(
    Wire.integer(2,1), Wire.integer(3,price), Wire.integer(4,403010001),
    Wire.integer(6,1), Wire.integer(7,1), Wire.integer(8,Math.round(price*0.065)),
    Wire.integer(1,x0.item), inst);
  try {
    const r = await conn.request(0x8f20020, Wire.blob(1,inner), 8000);
    const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
    const code=err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):null;
    console.log(`  → ${code!==null?'err '+code:'SUCCESS '+r.toString("hex").slice(0,90)}`);
    if(code===null)break;
  } catch(e){console.log(`  → ${e.message.slice(0,50)}`);}
  await new Promise(r=>setTimeout(r,500));
}
conn.close(); process.exit(0);
