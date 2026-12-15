import * as Wire from './wire.mjs';
import { ArenaClient, decodeMyOrders, decodePushItems } from './arena.mjs';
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
// ของขายได้ = cont=1 (คลัง) ไม่ pending — เลือก 3 ชิ้นที่เป็น item type เดียวกัน/ขยะ
const sellable = inv.filter(x=>!pending.has(x.item) && x.item!==202100002);
console.log(`sellable ${sellable.length}`);
sellable.forEach((x,i)=>{ if(i<25) console.log(`  [${i}] item=${x.item} inst=${String(x.instanceId).slice(-8)} x${x.count} cont=${String(x.container).slice(-6)} slot=${x.slot}`); });

const vendor = async (entries) => {
  const inner = Wire.concat(
    ...entries.map(e => Wire.blob(1, P(Wire.integer(1,e.f1), Wire.integer(2,e.f2)))),
    Wire.blob(2, Wire.integer(2,0)));
  const mark = conn.pushes.length;
  try {
    const r = await conn.request(0x8f40bb1, Wire.blob(1,inner), 8000);
    console.log(`  res ${r.length}B ${r.toString('hex').slice(0,40)}`);
  } catch(e){ console.log('  err:', e.message.slice(0,50)); }
  await new Promise(r=>setTimeout(r,800));
  for (const p of conn.pushes.slice(mark)) {
    let items=''; try{ items=decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}x${x.count}`).join('|'); }catch{}
    if(items) console.log(`  push 0x${p.message.toString(16)} ${items}`);
  }
};

// hypothesis A: f1 = index ใน inventory array (0-based)
const a = sellable[0];
console.log(`A) f1=arrayIdx=${inv.indexOf(a)} f2=1  [item=${a.item}]`);
await vendor([{f1: inv.indexOf(a), f2: 1}]);
// hypothesis B: f1 = 200+slot (sell panel numbering)
const b = sellable.find(x=>Number(x.container)===1);
if (b) { console.log(`B) f1=200+slot=${200+b.slot} f2=1  [item=${b.item}@${b.slot}]`); await vendor([{f1: 200+b.slot, f2: 1}]); }
// hypothesis C: f1 = slot แต่ f2 = qty เต็ม stack
const cIt = sellable[1];
if (cIt) { console.log(`C) f1=slot=${cIt.slot} f2=${cIt.count}  [item=${cIt.item}]`); await vendor([{f1: cIt.slot, f2: cIt.count}]); }
// hypothesis D: f1 = container*100 + slot
const d = sellable[2];
if (d) { console.log(`D) f1=${Number(d.container)}*100+${d.slot}=${Number(d.container)*100+d.slot} f2=1  [item=${d.item}]`); await vendor([{f1: Number(d.container)*100+d.slot, f2: 1}]); }
conn.close(); process.exit(0);
