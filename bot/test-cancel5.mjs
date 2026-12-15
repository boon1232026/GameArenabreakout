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
const target = orders[0];
console.log(`target: item=${target.item} ts=${target.ts} orderId=${target.orderId} price=${target.price}`);

const myBefore = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 8000));
const tries = [
  [0x8f20014, 'f1=orderId', Wire.integer(1,target.orderId)],
  [0x8f20014, 'f1=ts', Wire.integer(1,target.ts)],
  [0x8f20014, '{f1:ts,f2:item}', Wire.concat(Wire.integer(1,target.ts), Wire.integer(2,target.item))],
  [0x8f20014, '{f1:orderId,f2:item}', Wire.concat(Wire.integer(1,target.orderId), Wire.integer(2,target.item))],
  [0x8f20014, 'blob(order)', Wire.blob(1,Wire.concat(Wire.integer(1,target.ts),Wire.integer(9,target.orderId),Wire.integer(4,target.price)))],
  [0x8f20041, 'f1=orderId', Wire.integer(1,target.orderId)],
  [0x8f20015, 'f1=orderId', Wire.integer(1,target.orderId)],
  [0x8f20015, 'f1=ts', Wire.integer(1,target.ts)],
];
for (const [op,label,p] of tries) {
  let r;
  try { r = await conn.request(op, p, 6000); } catch(e){ console.log(`0x${op.toString(16)} ${label} → ${e.message.slice(0,40)}`); continue; }
  console.log(`0x${op.toString(16)} ${label} → ${r.length}B ${r.toString('hex').slice(0,60)}`);
  try {
    const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 6000));
    if (my.length !== myBefore.length) { console.log(`*** MY_ORDERS ${myBefore.length}→${my.length}!`, JSON.stringify(my)); }
  } catch {}
}
conn.close(); process.exit(0);
