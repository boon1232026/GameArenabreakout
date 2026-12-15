import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
const junk = inv.find(x=>x.row!==undefined && /^20/.test(String(x.item)) && x.count===1);
console.log(`item ${junk.item} inst=${junk.instanceId} at (${junk.col},${junk.row})`);
// variants: f2 = containerId ต่าง ๆ + coords (1,21) = cell211
for (const f2 of [3698893127789053017n, 0n, junk.instanceId]) {
  for (const [col,row] of [[1,21],[7,8],[1,1]]) {
    const req = Wire.concat(
      Wire.integer(1, 0), Wire.integer(2, f2),
      Wire.blob(3, Wire.concat(
        Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,1),
        Wire.blob(4, Wire.concat(Wire.integer(1,col), Wire.integer(2,row))),
        Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
    try {
      const r = await conn.request(0x8000014, req, 8000);
      const e = Wire.fields(r); const err=e.find(t=>t.number===1&&t.wire===2);
      const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 'OK';
      console.log(`f2=${f2} (${col},${row}): code=${code}`);
    } catch(e2) { console.log(`f2=${f2} (${col},${row}) err ${e2.message}`); }
    await new Promise(r=>setTimeout(r,300));
  }
}
conn.close(); process.exit(0);
