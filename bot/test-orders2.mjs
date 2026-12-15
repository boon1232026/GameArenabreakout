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
  } } catch (e) { console.log(' '.repeat(d) + '(raw ' + buf.toString('hex').slice(0, 160) + ')'); }
};
const r = await conn.request(0x8f20030, Buffer.alloc(0), 15000);
console.log(`--- MY_ORDERS_DETAIL ${r.length}B ---`);
dump(r);
conn.close(); process.exit(0);
