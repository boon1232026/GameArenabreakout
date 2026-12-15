import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory||[];
console.log('total:', inv.length);
const byItem = {};
for (const x of inv) (byItem[x.item]=byItem[x.item]||[]).push(`${String(x.instanceId).slice(-6)}x${x.count}`);
for (const it of [201030609, 201080004, 408070006, 201040124, 201070301])
  console.log(`${it}:`, byItem[it]?.join(' | ') || 'NONE');
conn.close(); process.exit(0);
