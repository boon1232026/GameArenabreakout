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

const orders = [];
const det = await conn.request(0x8f20030, Buffer.alloc(0), 10000);
for (const f of Wire.fields(det)) {
  if (f.number !== 2 || f.wire !== 2) continue;
  const r = Wire.fields(f.bytes);
  const sub = Wire.fields(r.find(t=>t.number===5&&t.wire===2)?.bytes||Buffer.alloc(0));
  const sub1 = Wire.fields(sub.find(t=>t.number===1&&t.wire===2)?.bytes||Buffer.alloc(0));
  const itemRec = Wire.fields(sub1.find(t=>t.number===1&&t.wire===2)?.bytes||Buffer.alloc(0));
  orders.push({ ts: Wire.number(r,1), price: Number(Wire.number(r,4)), orderId: Wire.number(r,9), item: Number(Wire.number(itemRec,1)) });
}
console.log('orders:', orders.length);
const target = orders.find(o=>o.item===301020015) || orders[0];
console.log(`target: item=${target.item} ts=${target.ts} orderId=${target.orderId}`);

// payload variants × opcode sweep
const payloads = [
  ['f1=oid', Wire.integer(1,target.orderId)],
  ['{f1:oid,f2:item}', Wire.concat(Wire.integer(1,target.orderId), Wire.integer(2,target.item))],
  ['{f1:item,f2:ts}', Wire.concat(Wire.integer(1,target.item), Wire.integer(2,target.ts))],
];
const cands = [];
for (let op=0x8f20015; op<=0x8f20050; op++) {
  if ([0x8f20017,0x8f20020,0x8f20022,0x8f20028,0x8f20029,0x8f20030,0x8f20031,0x8f20032,0x8f20033,0x8f20034,0x8f20040,0x8f20041].includes(op)) continue;
  cands.push(op);
}
for (const op of cands) {
  for (const [label,p] of payloads) {
    let r;
    try { r = await conn.request(op, p, 4000); } catch(e){ continue; }
    if (!r.length) continue;
    // interesting if not the usual error shape (0a0b = f1{f1:code})
    const first = r[0];
    if (first !== 0x0a || r.length > 20) console.log(`0x${op.toString(16)} ${label} → ${r.length}B ${r.toString('hex').slice(0,80)}`);
  }
}
console.log('sweep done — แสดงเฉพาะ res ที่ไม่ใช่ error มาตรฐาน');
conn.close(); process.exit(0);
