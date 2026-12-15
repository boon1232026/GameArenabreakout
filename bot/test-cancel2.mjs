import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;

// ORDER_DETAIL → เอา orderId จริง (f10)
const res = await conn.request(0x8f20033, Buffer.alloc(0), 15000);
const oids = [];
for (const f of Wire.fields(res)) {
  if (f.number === 2 && f.wire === 2) {
    const fs = [...Wire.fields(f.bytes)];
    const oid = fs.find(x=>x.number===10)?.value;
    const item = fs.find(x=>x.number===11)?.value;
    const price = fs.find(x=>x.number===2)?.value;
    if (oid) oids.push({ oid, item, price });
  }
}
console.log('orders:', oids.map(o=>`${o.item}@${o.price} id=${o.oid}`).join('\n  '));
if (!oids.length) process.exit(0);

// ลอง cancel — candidates พร้อม payload รูปแบบต่าง ๆ
const oid = oids[0].oid;
const candidates = [0x8f20021, 0x8f20023, 0x8f20024, 0x8f20025, 0x8f20026, 0x8f2002a, 0x8f2002b];
const shapes = [
  ['f1:oid', Wire.integer(1, oid)],
  ['f2:oid', Wire.integer(2, oid)],
  ['f1{f1:oid}', Wire.blob(1, Wire.integer(1, oid))],
];
outer:
for (const cmd of candidates) {
  for (const [name, shape] of shapes) {
    try {
      const r = await conn.request(cmd, shape, 6000);
      console.log(`0x${cmd.toString(16)} ${name} → ${r.length}B ${r.toString('hex').slice(0,50)}`);
      break outer;   // สำเร็จ — พอ
    } catch(e){ if (!e.message.includes('timeout')) console.log(`0x${cmd.toString(16)} ${name} → ${e.message.slice(0,55)}`); }
  }
}
// เช็กจำนวนออเดอร์อีกครั้ง
const res2 = await conn.request(CMD.MY_ORDERS, Buffer.alloc(0), 10000);
console.log('orders left:', String(Wire.fields(res2).find(f=>f.number===3)?.value ?? '?'));
conn.close(); process.exit(0);
