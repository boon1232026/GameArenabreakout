import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const want = [408050005, 408050012, 408050007, 408050003, 408050006];
const mine = (conn.inventory||[]).filter(x => want.includes(x.item));
console.log('ของเป้าหมายในคลัง:', mine.map(m=>`${m.item}×${m.count}@${m.instanceId} cont=${String(m.container).slice(0,10)}`));
for (const box of [3]) {
  const m = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box), Wire.integer(2,0)), 10000));
  if (m.length) console.log(`mail box ${box}: ${m.length} ฉบับ`);
}
conn.close(); process.exit(0);
