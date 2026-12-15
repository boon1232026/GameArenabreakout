import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
for (let b=0; b<=15; b++) {
  try {
    const raw = await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,b),Wire.integer(2,0)), 8000);
    const mails = decodeMailList(raw);
    console.log(`box${b}: ${mails.length} mails ${mails.slice(0,3).map(m=>`[${m.box},id${String(m.mailId).slice(-6)}]`).join('')} (${raw.length}B)`);
  } catch(e){ console.log(`box${b}: ${e.message.slice(0,40)}`); }
}
conn.close(); process.exit(0);
