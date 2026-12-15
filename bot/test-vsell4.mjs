// brute-force bb1 cells bottom-up in sets — f2 = qty=1
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password, loArg, hiArg] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
const koen = inv.filter(x=>x.item===403010001).reduce((s,x)=>s+x.count,0);
console.log('inventory', inv.length, 'items | koen', koen);
const lo = Number(loArg||0), hi = Number(hiArg||300);
// fire sets of 20 cells, from hi down to lo
for (let top = hi; top >= lo; top -= 20) {
  const cells = [];
  for (let p = top; p > top-20 && p >= lo; p--) cells.push(p);
  const req = Wire.concat(
    Wire.blob(1, Wire.concat(...cells.map(p =>
      Wire.blob(1, Wire.concat(Wire.integer(1, p), Wire.integer(2, 1)))))),
    Wire.blob(2, Wire.integer(2, 0)));
  try {
    const r = await conn.request(0x8f40bb1, req, 8000);
    console.log(`cells ${cells[cells.length-1]}..${cells[0]}: res ${r.length}B`);
  } catch(e) { console.log(`cells ${cells[cells.length-1]}..${cells[0]}: err ${e.message}`); }
  await new Promise(r=>setTimeout(r,300));
}
// รอ push แล้วเช็ก pushes
await new Promise(r=>setTimeout(r,3000));
const pushes = conn.pushes || [];
console.log('pushes:', pushes.length);
conn.close(); process.exit(0);
