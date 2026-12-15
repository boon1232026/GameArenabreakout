// 0x8000014: f3 = {srcCol, srcRow, type}, f4 = {dstCol, dstRow}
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
// variants: f3 = src coords จริง + dst (7,8) swap / (1,21) panel
for (const [f3a,f3b,f3c, dc,dr,tag] of [
  [junk.col, junk.row, 1, 7, 8, 'src→(7,8)swap'],
  [junk.col, junk.row, 1, 1, 21, 'src→(1,21)panel?'],
  [junk.col, junk.row, 2, 1, 21, 'type2→panel'],
  [junk.col, junk.row, 1, 1, 51, 'src→(1,51)free'],
]) {
  const req = Wire.concat(
    Wire.integer(1, 0), Wire.integer(2, junk.instanceId),
    Wire.blob(3, Wire.concat(
      Wire.integer(1,f3a), Wire.integer(2,f3b), Wire.integer(3,f3c),
      Wire.blob(4, Wire.concat(Wire.integer(1,dc), Wire.integer(2,dr))),
      Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
  try {
    const r = await conn.request(0x8000014, req, 8000);
    const e = Wire.fields(r); const err=e.find(t=>t.number===1&&t.wire===2);
    const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 'SUCCESS';
    console.log(`${tag}: code=${code}`);
  } catch(e2) { console.log(`${tag} err ${e2.message}`); }
  await new Promise(r=>setTimeout(r,400));
}
conn.close(); process.exit(0);
