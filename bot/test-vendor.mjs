import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodePushItems, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const P = (...f)=>Wire.concat(...f);

const pending = new Set(decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 10000)).map(o=>o.item));
const inv = conn.inventory || [];
const koenBefore = inv.filter(x=>x.item===202100002).reduce((s,x)=>s+x.count,0);
console.log(`koen before ≈ ${koenBefore} (30/stack)`);
console.log(`inventory ${inv.length} items, pending=${[...pending].join(',')}`);
// เลือกของธรรมดาถูก ๆ ที่ไม่ pending — โชว์ 20 ตัวแรกพร้อม slot
for (const x of inv.slice(0,30)) {
  console.log(`  item=${x.item} inst=${String(x.instanceId).slice(-8)} count=${x.count} cont=${x.container} slot=${x.slot} ${pending.has(x.item)?'[PENDING]':''}`);
}
// เลือกตัวแรกที่ไม่ pending และ count>=1
const v = inv.find(x=>!pending.has(x.item));
if (!v) { console.log('ไม่มีของขายได้'); process.exit(0); }
console.log(`\nลอง vendor sell item=${v.item} slot=${v.slot} count=${v.count}`);
const entries = [{slot: v.slot, qty: 1}];
const inner = Wire.concat(
  ...entries.map(e => Wire.blob(1, P(Wire.integer(1,e.slot), Wire.integer(2,e.qty)))),
  Wire.blob(2, Wire.integer(2,0)));
const payload = Wire.blob(1, inner);
console.log('payload:', payload.toString('hex'));
const mark = conn.pushes.length;
try {
  const r = await conn.request(0x8f40bb1, payload, 10000);
  console.log(`res ${r.length}B ${r.toString('hex').slice(0,80)}`);
} catch(e){ console.log('err:', e.message.slice(0,60)); }
await new Promise(r=>setTimeout(r,1500));
for (const p of conn.pushes.slice(mark)) {
  let items=''; try{ items=decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}x${x.count}`).join('|'); }catch(e){ items='[decode fail]'; }
  console.log(`push 0x${p.message.toString(16)} ${p.payload.length}B ${items}\n   hex ${p.payload.toString('hex')}`);
}
conn.close(); process.exit(0);
