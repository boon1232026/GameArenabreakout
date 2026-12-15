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
console.log(`item ${junk.item} at (${junk.col},${junk.row}) inst=${junk.instanceId}`);
const occupant = inv.find(x=>x.col===7&&x.row===8);
console.log('cell(7,8) has:',occupant?.item,occupant?.instanceId);
// ลอง move ไป (7,8) เหมือน pcap + ลอง variant ของ f3.f1/f2/f3
const variants=[[0,0,1],[0,0,0],[1,0,1],[0,1,1],[0,0,2]];
for (const [a,b,d] of variants) {
  const req = Wire.concat(
    Wire.integer(1, 0), Wire.integer(2, junk.instanceId),
    Wire.blob(3, Wire.concat(
      Wire.integer(1,a), Wire.integer(2,b), Wire.integer(3,d),
      Wire.blob(4, Wire.concat(Wire.integer(1,7), Wire.integer(2,8))),
      Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
  try {
    const r = await conn.request(0x8000014, req, 8000);
    const e = Wire.fields(r); const err=e.find(t=>t.number===1&&t.wire===2);
    const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 'OK?';
    console.log(`f3{${a},${b},${d}} → res ${r.length}B code=${code}`);
  } catch(e2) { console.log(`f3{${a},${b},${d}} err ${e2.message}`); }
  await new Promise(r=>setTimeout(r,400));
}
conn.close(); process.exit(0);
