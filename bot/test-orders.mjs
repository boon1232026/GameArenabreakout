import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf, d = 0) => {
  try { for (const f of Wire.fields(buf)) {
    if (f.wire === 2) { console.log(' '.repeat(d) + `f${f.number} {`); dump(f.bytes, d + 2); console.log(' '.repeat(d) + '}'); }
    else console.log(' '.repeat(d) + `f${f.number} = ${f.value}`);
  } } catch (e) { console.log(' '.repeat(d) + '(raw ' + buf.toString('hex').slice(0, 200) + ')'); }
};
// settle ก่อน แล้วดูออเดอร์ที่แขวนอยู่
try { await conn.request(CMD.MARKET_SETTLE, Wire.integer(1, 0), 8000); console.log('settle ok'); } catch (e) { console.log('settle:', e.message.slice(0, 40)); }
for (const [name, op] of [['MY_ORDERS 0x8f20022', 0x8f20022], ['ORDER_DETAIL 0x8f20033', 0x8f20033]]) {
  try {
    const r = await conn.request(op, Buffer.alloc(0), 12000);
    console.log(`--- ${name} (${r.length}B) ---`); dump(r);
  } catch (e) { console.log(`--- ${name}: ${e.message}`); }
}
conn.close(); process.exit(0);
