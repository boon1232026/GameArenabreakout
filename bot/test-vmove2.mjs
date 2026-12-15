import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
const used = new Set(inv.filter(x=>x.row!==undefined).map(x=>x.row*10+x.col));
const junk = inv.find(x=>x.row!==undefined && /^20/.test(String(x.item)) && x.count===1);
console.log(`item ${junk.item} inst=${junk.instanceId} at (${junk.col},${junk.row}) | max cell=${Math.max(...used)}`);
// หา cell ว่างหลัง maxRow
const free = [];
for (let r=0;r<60 && free.length<8;r++) for(let col=1;col<=10 && free.length<8;col++){const cc=r*10+col;if(!used.has(cc))free.push([col,r,cc]);}
console.log('free cells tail:',free.slice(-8).map(x=>`(${x[0]},${x[1]})c${x[2]}`).join(' '));
// ลองย้ายไปหลายแถว — ทีละ row เป้าหมาย
for (const targetRow of [40, 45, 50, 21, 35]) {
  const dst = free.find(f=>f[1]===targetRow);
  if (!dst) { console.log(`row ${targetRow}: no free col`); continue; }
  const req = Wire.concat(
    Wire.integer(1, 0), Wire.integer(2, junk.instanceId),
    Wire.blob(3, Wire.concat(
      Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,1),
      Wire.blob(4, Wire.concat(Wire.integer(1,dst[0]), Wire.integer(2,dst[1]))),
      Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
  try {
    const r = await conn.request(0x8000014, req, 8000);
    const e = Wire.fields(r); const err = e.find(t=>t.number===1&&t.wire===2);
    const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 0;
    console.log(`→ (${dst[0]},${dst[1]}) res ${r.length}B code=${code}`);
    if (!code) break;
  } catch(e2) { console.log(`→ row ${targetRow} err ${e2.message}`); }
  await new Promise(r=>setTimeout(r,400));
}
await new Promise(r=>setTimeout(r,1000));
conn.close(); process.exit(0);
