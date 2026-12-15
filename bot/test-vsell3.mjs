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
// ดึงตารางราคา NPC
const vend = new Map();
const vt = await conn.request(0x8f40701, Wire.integer(1,0), 15000);
for (const f of Wire.fields(vt)) if (f.number===2&&f.wire===2) {
  const e=Wire.fields(f.bytes);
  vend.set(Number(Wire.number(e,1)), {v3:Number(Wire.number(e,3)),v4:Number(Wire.number(e,4)),v5:Number(Wire.number(e,5))});
}
console.log('vendor table:', vend.size, 'items');
// หาขยะที่อยู่ในตาราง NPC (NPC รับซื้อ) — ลอง 3 ตัวท้าย list
const sellable = inv.map((it,idx)=>({it,idx})).filter(({it})=>vend.has(it.item) && it.item<400000000);
console.log('sellable junk count:', sellable.length);
for (const p of sellable.slice(-3)) {
  const v = vend.get(p.it.item);
  console.log(`try pos=${p.idx} item=${p.it.item} ×${p.it.count} vend:${v.v3}/${v.v4}/${v.v5}`);
  const req = Wire.concat(
    Wire.blob(1, Wire.blob(1, Wire.concat(Wire.integer(1, p.idx), Wire.integer(2, p.it.count)))),
    Wire.blob(2, Wire.integer(2, 0)));
  try { const r = await conn.request(0x8f40bb1, req, 8000); console.log('  res', r.length+'B', r.toString('hex').slice(0,60)); }
  catch(e){ console.log('  err', e.message.slice(0,60)); }
  await new Promise(r=>setTimeout(r,600));
}
conn.close(); process.exit(0);
