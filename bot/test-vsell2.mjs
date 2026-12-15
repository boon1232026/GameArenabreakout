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
console.log('inventory', inv.length, 'items — last 15 entries:');
for (let i=inv.length-15;i<inv.length;i++) console.log(` [${i}] ${inv[i].item} ×${inv[i].count} inst=${inv[i].instanceId}`);
// ส่ง bb1 ด้วย array index ของของชิ้นสุดท้าย 2 ชิ้น (ขยะ) f2=count
const picks = inv.slice(-2);
const req = Wire.concat(
  Wire.blob(1, ...picks.map((p,k)=>Wire.blob(1, Wire.concat(
    Wire.integer(1, inv.indexOf(p)), Wire.integer(2, p.count))))),
  Wire.blob(2, Wire.integer(2, 0)));
console.log('send:', picks.map((p)=>`pos=${inv.indexOf(p)}:${p.item}×${p.count}`).join(' '));
try {
  const r = await conn.request(0x8f40bb1, req, 8000);
  console.log('res', r.length+'B', r.toString('hex').slice(0,120));
} catch(e) { console.log('err', e.message); }
await new Promise(r=>setTimeout(r,2000));
conn.close(); process.exit(0);
