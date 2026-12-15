import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const pending = new Set(decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0),8000)).map(o=>o.item));
console.log("pending items:", [...pending].join(","));
const inv = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n && x.col!==undefined && !pending.has(x.item));
console.log("candidates:", inv.slice(0,8).map(x=>`${x.item}(${x.col},${x.row})×${x.count}`).join(" "));

for (const x0 of inv.slice(0,5)) {
  const price = 999;
  const inst = Wire.blob(5, Wire.concat(Wire.integer(1,0), Wire.integer(2,x0.instanceId), Wire.integer(3,1)));
  const inner = Wire.concat(
    Wire.integer(2,1), Wire.integer(3,price), Wire.integer(4,403010001),
    Wire.integer(6,1), Wire.integer(7,1), Wire.integer(8,Math.round(price*0.065)),
    Wire.integer(1,x0.item), inst);
  try {
    const r = await conn.request(0x8f20020, Wire.blob(1,inner), 8000);
    const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
    const code=err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):null;
    if(code!==null){console.log(`${x0.item}: err ${code}`);continue;}
    const f2=e.find(t=>t.number===2&&t.wire===2);
    console.log(`${x0.item}: SUCCESS res=${r.toString("hex").slice(0,100)}`);
    break;
  } catch(e){console.log(`${x0.item}: ${e.message.slice(0,50)}`);}
  await new Promise(r=>setTimeout(r,500));
}
conn.close(); process.exit(0);
