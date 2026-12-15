import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n && x.col!==undefined);
const x0 = inv.find(x=>/^[24]/.test(String(x.item)) && x.count===1) || inv[0];
const instId = x0.instanceId;
console.log(`item ${x0.item} inst=${instId} (${x0.col},${x0.row})`);

// MARKET_SELL format ตาม pcap: f1{f2:qty, f3:price, f4:koen, f6:1, f7:?, f8:?, f1:itemId, f5[]{f1:0,f2:instId,f3:qty}}
const price = 999;
for (const [f7,f8] of [[1,Math.round(price*0.065)],[1,0],[4,Math.round(price*0.065)]]) {
  const inst = Wire.blob(5, Wire.concat(Wire.integer(1,0), Wire.integer(2,instId), Wire.integer(3,1)));
  const inner = Wire.concat(
    Wire.integer(2,1), Wire.integer(3,price), Wire.integer(4,403010001),
    Wire.integer(6,1), Wire.integer(7,f7), Wire.integer(8,f8),
    Wire.integer(1,x0.item), inst);
  try {
    const r = await conn.request(0x8f20020, Wire.blob(1,inner), 8000);
    const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
    const code=err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):null;
    if(code!==null) console.log(`f7=${f7} f8=${f8}: err ${code}`);
    else {
      const f2=e.find(t=>t.number===2&&t.wire===2);
      console.log(`f7=${f7} f8=${f8}: SUCCESS res=${r.toString("hex").slice(0,80)}`);
      break;
    }
  } catch(e){console.log(`f7=${f7} f8=${f8}: ${e.message.slice(0,50)}`);}
  await new Promise(r=>setTimeout(r,500));
}
conn.close(); process.exit(0);
