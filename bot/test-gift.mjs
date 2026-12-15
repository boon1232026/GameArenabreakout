import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const koenBefore = (conn.inventory||[]).find(x=>x.item===403010001)?.count||0;
console.log(`koen before: ${koenBefore}`);
for (const cid of [6,3,1]) {
  try {
    const r = await conn.request(0x800010d, Wire.concat(Wire.integer(1,cid), Wire.integer(2,0)), 8000);
    console.log(`cid=${cid} res ${r.length}B: ${r.toString("hex").slice(0,80)}`);
  } catch(e) { console.log(`cid=${cid} err: ${e.message.slice(0,60)}`); }
  await new Promise(r=>setTimeout(r,400));
}
conn.close(); process.exit(0);
