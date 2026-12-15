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
const req = async (op,p,t=8000) => { try { return await conn.request(op,p,t); } catch(e){ return 'ERR '+e.message.slice(0,60); } };

const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 10000));
console.log('MY_ORDERS ก่อน:', JSON.stringify(my));
const item = my[0]?.item;
if (!item) { console.log('no pending'); process.exit(0); }

// candidate opcodes ในตระกูล market ที่ยังไม่รู้จัก — payload {f1:itemId}
const cands = [0x8f20015,0x8f20016,0x8f20018,0x8f20019,0x8f20021,0x8f20023,0x8f20024,0x8f20025,0x8f20026,0x8f20027,0x8f20031,0x8f20035,0x8f20036];
for (const op of cands) {
  const r = await req(op, Wire.integer(1,item));
  const out = Buffer.isBuffer(r) ? `${r.length}B ${r.toString('hex').slice(0,60)}` : r;
  console.log(`0x${op.toString(16)} {f1:${item}} → ${out}`);
  const chk = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 8000));
  if (chk.length !== my.length) { console.log(`*** MY_ORDERS เปลี่ยน ${my.length}→${chk.length} หลัง 0x${op.toString(16)}!`, JSON.stringify(chk)); break; }
}
conn.close(); process.exit(0);
