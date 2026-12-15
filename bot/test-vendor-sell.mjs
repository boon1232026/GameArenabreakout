// ขาย NPC ผ่าน 0x80000d4 (f2:1 = sell mode)
// req {f1:{f1:instId, f2:qty, f3:expectedKoen, f4:403010001, f5:0}, f2:1, f5:0}
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;

// 1) ดึงตารางราคา 0x8f40701
const t = await conn.request(0x8f40701, Wire.integer(1,1), 15000).catch(()=>null);
const table = new Map();
if (t) {
  for (const rec of Wire.fields(t).filter(f=>f.number===2&&f.wire===2)) {
    const r = Wire.fields(rec.bytes);
    const g = n => { const x=r.find(t2=>t2.number===n); return x?Number(x.value):0; };
    table.set(g(1), {f3:g(3), f4:g(4), f5:g(5)});
  }
}
console.log(`price table: ${table.size} items`);

// 2) หาขยะขายได้ (กระสุน/ของ 20x/40x ที่ไม่ใช่ koen)
const inv = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n);
const koen = inv.find(x=>x.item===403010001);
const before = (conn.inventory||[]).find(x=>x.item===403010001)?.count||0;
console.log(`koen before: ${before}, inv items: ${inv.length}`);

// 3) ขาย 1 ชิ้น
const item = inv.find(x=>{const p=table.get(x.item); return p && Math.floor(p.f5/5)>0 && /^[24]/.test(String(x.item));});
if (!item) { console.log("no sellable item"); process.exit(0); }
const unit = Math.floor((table.get(item.item)?.f5||0)/5);
const qty = 1;
const price = unit*qty;
console.log(`selling ${item.item} inst=${item.instanceId} qty=${qty} expect=${price} (table f5=${table.get(item.item)?.f5})`);

const sellRec = Wire.concat(
  Wire.integer(1, item.instanceId),
  Wire.integer(2, qty),
  Wire.integer(3, price),
  Wire.integer(4, 403010001),
  Wire.integer(5, 0));
const req = Wire.concat(Wire.blob(1, sellRec), Wire.integer(2,1), Wire.integer(5,0));
const r = await conn.request(0x80000d4, req, 8000);
const res = Wire.fields(r);
console.log("res:", JSON.stringify(res.map(f=>f.wire===2?{f:f.number,raw:f.bytes.toString("hex")}:{f:f.number,v:String(f.value)})));
// ถอด res: f2{f1:itemId, f2:amount}
const f2 = res.find(f=>f.number===2&&f.wire===2);
if (f2) { const inn=Wire.fields(f2.bytes); console.log(`→ got itemId=${inn.find(f=>f.number===1)?.value} x${inn.find(f=>f.number===2)?.value}`); }
conn.close(); process.exit(0);
