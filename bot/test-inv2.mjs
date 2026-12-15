import { ArenaClient, CMD } from './arena.mjs';
import * as Wire from './wire.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
for (const it of [101010021, 201050146]) {
  const f = (conn.inventory||[]).filter(x=>x.item===it);
  console.log(`${it}: ${f.length ? f.map(x=>`inst ${String(x.instanceId).slice(-6)} x${x.count}`).join('|') : 'ไม่มีในคลัง'}`);
}
conn.close(); process.exit(0);
