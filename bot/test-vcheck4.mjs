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
const before = {104040001:1, 201050002:2};
for (const id of Object.keys(before)) {
  const n = inv.filter(x=>String(x.item)===id).length;
  console.log(`item ${id}: มี ${n} ชิ้น (ก่อนหน้า ${before[id]})`, n<before[id]?'→ ขายแล้ว!':'→ ยังอยู่');
}
const koen = inv.filter(x=>x.item===403010001).reduce((s,x)=>s+Number(x.count),0);
console.log('koen total:', koen);
conn.close(); process.exit(0);
