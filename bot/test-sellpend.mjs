import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders, marketSellPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password, itemIdS] = process.argv.slice(2);
const ITEM = Number(itemIdS || 301020015);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
process.env.DUMP_LOGIN = '/tmp/ab-login2.bin';
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const fs = await import('node:fs');
const raw = fs.readFileSync('/tmp/ab-login2.bin');

const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 10000));
console.log('MY_ORDERS:', JSON.stringify(my));

// dump flags ของ ITEM ใน login inventory
const f4 = Wire.fields(raw).find(t=>t.number===4&&t.wire===2);
for (const e of Wire.fields(f4?.bytes||Buffer.alloc(0))) {
  if (e.number!==2||e.wire!==2) continue;
  const it = Wire.fields(e.bytes);
  const idm = Wire.fields((it.find(t=>t.number===1&&t.wire===2)||{bytes:Buffer.alloc(0)}).bytes);
  if (Number(Wire.number(idm,1)) !== ITEM) continue;
  const sl = Wire.fields((it.find(t=>t.number===2&&t.wire===2)||{bytes:Buffer.alloc(0)}).bytes);
  console.log(`item=${ITEM} inst=${Wire.number(idm,2)} flags: ${sl.map(f=>`f${f.number}=${f.wire===2?'{..}':f.value}`).join(' ')}`);
  // ลองขาย
  const inst = Wire.number(idm,2);
  try {
    const r = await conn.request(CMD.MARKET_SELL, marketSellPayload([{instanceId:inst,count:1}], ITEM, 999999), 8000);
    console.log(`SELL → ${r.length}B ${r.toString('hex').slice(0,60)}`);
  } catch(e){ console.log('SELL →', e.message.slice(0,60)); }
}
conn.close(); process.exit(0);
