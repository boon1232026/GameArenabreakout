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
const junk = inv.find(x=>!pending.has(x.item) && x.item!==202100002 && x.item!==403010001);
console.log(`junk target: item=${junk.item} inst=${junk.instanceId} slot=${junk.slot} cont=${junk.container}`);
const instB = Wire.integer(1, junk.instanceId);

// สแกน opcode รอบ 0x8f40bb1 + ตระกูล 0x8f40b00-b30 ด้วย {f1:instId}
const ops = [0x8f40bb0,0x8f40bb2,0x8f40bb3,0x8f40bb4,0x8f40bb5,0x8f40bb6,0x8f40bb7,0x8f40bb8,
             0x8f40b00,0x8f40b01,0x8f40b02,0x8f40b03,0x8f40b04,0x8f40b05,0x8f40b07,0x8f40b08,
             0x8f40ba0,0x8f40ba1,0x8f40bc0,0x8f40bc1,0x8f40bd0,0x8f40bd1];
for (const op of ops) {
  try {
    const r = await conn.request(op, instB, 6000);
    const msg = r.length ? `res ${r.length}B ${r.toString('hex').slice(0,60)}` : 'res 0B';
    if (r.length) console.log(`0x${op.toString(16)}: ${msg}`);
  } catch(e){ console.log(`0x${op.toString(16)}: ${e.message.slice(0,55)}`); }
}
// ลองด้วย {f1:instId, f2:1} บนตัวหลัก ๆ
const pay2 = P(Wire.integer(1,junk.instanceId), Wire.integer(2,1));
for (const op of [0x8f40bb2,0x8f40ba0,0x8f40bc0,0x8f40bd0]) {
  try {
    const r = await conn.request(op, pay2, 6000);
    if (r.length) console.log(`0x${op.toString(16)}+f2: res ${r.length}B ${r.toString('hex').slice(0,60)}`);
  } catch(e){ console.log(`0x${op.toString(16)}+f2: ${e.message.slice(0,55)}`); }
}
conn.close(); process.exit(0);
