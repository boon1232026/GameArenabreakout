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
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const dump = (buf, d=0) => {
  try { for (const f of Wire.fields(buf)) {
    if (f.wire === 2) { console.log(' '.repeat(d)+`f${f.number} {`); dump(f.bytes, d+2); console.log(' '.repeat(d)+'}'); }
    else console.log(' '.repeat(d)+`f${f.number} = ${f.value}`);
  } } catch(e){ console.log(' '.repeat(d)+'(raw '+buf.toString('hex').slice(0,120)+')'); }
};

// ดึง MY_ORDERS → orderIds
const res = await conn.request(CMD.MY_ORDERS, Buffer.alloc(0), 15000);
const orders = [];
const walk = (buf) => { for (const f of Wire.fields(buf)) {
  if (f.wire === 2) {
    try { const inner = [...Wire.fields(f.bytes)];
      const item = inner.find(x=>x.number===1)?.value;
      const oid  = inner.find(x=>x.number===2 && x.wire===0)?.value;
      if (item && oid && item > 10000n) orders.push({ item: String(item), oid: String(oid), raw: f.bytes });
    } catch {}
    walk(f.bytes);
  }
}};
walk(res);
console.log('orders:', J(orders.map(o=>({item:o.item,oid:o.oid}))));
console.log('--- order[0] raw decode ---'); dump(orders[0]?.raw || Buffer.alloc(0));

// ลอง cancel candidates กับ order แรก
const oid = BigInt(orders[0].oid);
for (const cmd of [0x8f20021, 0x8f20023, 0x8f20024]) {
  for (const shape of [Wire.integer(1, oid), Wire.concat(Wire.integer(1, orders[0].item), Wire.integer(2, oid))]) {
    try {
      const r = await conn.request(cmd, shape, 8000);
      console.log(`cmd 0x${cmd.toString(16)} payload=${shape.toString('hex').slice(0,40)} → ${r.length}B`, r.toString('hex').slice(0,60));
    } catch(e){ console.log(`cmd 0x${cmd.toString(16)} → ${e.message.slice(0,60)}`); }
  }
}
conn.close(); process.exit(0);
