import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
for (const box of [1,2,3,4,5,6,8,9,10]) {
  const before = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 10000));
  if (!before.length) continue;
  console.log(`box${box}: ${before.length} เมล → claim-all…`);
  const res = await conn.request(CMD.MAIL_CLAIM, Wire.concat(Wire.integer(1,box),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0)), 12000);
  console.log(`  res ${res.length}B ${res.toString('hex').slice(0,60)}`);
  await new Promise(r=>setTimeout(r,1000));
  const after = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 10000));
  console.log(`  หลัง claim: ${after.length} เมล ${after.length?'← ยังอยู่!':'← เคลมจริง ✓'}`);
}
conn.close(); process.exit(0);
