// ทดสอบ 0x8f40bb1: f1.f1 = index ในรายการ inventory (f4.f2[] ของ login res), f1.f2 = ???
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
console.log('inventory', inv.length, 'items');
// ขยะ 2010xx/1010xx/2020xx — ของที่น่าจะขาย NPC ได้
const junk = inv.map((it, idx) => ({ it, idx }))
  .filter(({it}) => /^(20[12]|101)/.test(String(it.item)));
console.log('junk:', junk.map(j=>`[${j.idx}]${j.it.item}×${j.it.count}`).slice(0,25).join(' '));
const pick = junk[0];
if (!pick) { console.log('no junk'); process.exit(0); }
console.log(`TRY pos=${pick.idx} item=${pick.it.item} inst=${pick.it.instanceId} (f2=1)`);
const req = Wire.concat(
  Wire.blob(1, Wire.blob(1, Wire.concat(Wire.integer(1, pick.idx), Wire.integer(2, 1)))),
  Wire.blob(2, Wire.integer(2, 0)));
try {
  const r = await conn.request(0x8f40bb1, req, 8000);
  console.log('res', r.length+'B', r.toString('hex').slice(0,80));
} catch(e) { console.log('err', e.message); }
await new Promise(r=>setTimeout(r,2000));
conn.close(); process.exit(0);
