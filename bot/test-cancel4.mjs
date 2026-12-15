import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;

// parse 0x8f20030 records → orderIds
const orders = [];
const det = await conn.request(0x8f20030, Buffer.alloc(0), 10000);
for (const f of Wire.fields(det)) {
  if (f.number !== 2 || f.wire !== 2) continue;
  const r = Wire.fields(f.bytes);
  const itemRec = Wire.fields(Wire.fields(Wire.fields(Wire.fields(f.bytes).find(t=>t.number===5&&t.wire===2)?.bytes||Buffer.alloc(0)).find(t=>t.number===1&&t.wire===2)?.bytes||Buffer.alloc(0)).find(t=>t.number===1&&t.wire===2)?.bytes||Buffer.alloc(0));
  orders.push({ ts: Wire.number(r,1), qty: Number(Wire.number(r,2)), price: Number(Wire.number(r,4)), type: Number(Wire.number(r,7)), orderId: Wire.number(r,9), item: Number(Wire.number(itemRec,1)) });
}
console.log('orders:', orders.length);
for (const o of orders.slice(0,8)) console.log(`  item=${o.item} ts=${o.ts} price=${o.price} type=${o.type} orderId=${o.orderId}`);

// ลองยกเลิกออเดอร์ล่าสุดด้วย orderId — candidate opcodes
const target = orders[0];
console.log(`\nลอง cancel orderId=${target.orderId} (item=${target.item})`);
const myBefore = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 8000));
const cands = [0x8f20023,0x8f20024,0x8f20025,0x8f20026,0x8f20027,0x8f20015,0x8f2002a,0x8f2002b];
for (const op of cands) {
  for (const [label,p] of [['f1', Wire.integer(1,target.orderId)], ['f1rec', Wire.blob(1, Wire.concat(Wire.integer(1,target.orderId), Wire.integer(2,target.item)))]]) {
    let r;
    try { r = await conn.request(op, p, 6000); } catch(e){ r = null; }
    if (r === null) continue;
    const hex = r.toString('hex').slice(0,50);
    console.log(`0x${op.toString(16)} {${label}} → ${r.length}B ${hex}`);
    const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 6000)).catch?.(()=>[]) || await (async()=>{ try{return decodeMyOrders(await conn.request(0x8f20022,Buffer.alloc(0),6000));}catch{return null;} })();
    if (my && my.length < myBefore.length) { console.log(`*** MY_ORDERS ${myBefore.length}→${my.length} — CANCEL สำเร็จ!`); conn.close(); process.exit(0); }
  }
}
console.log('ไม่มีตัวไหนเปลี่ยน MY_ORDERS');
conn.close(); process.exit(0);
