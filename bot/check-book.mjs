import fs from 'fs';
import * as Wire from './wire.mjs';
import { ArenaClient, decodeOrderBook, marketBookPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) {
  console.log('[captcha] solving…');
  acc = await c.accountLogin(email, password, await solveCaptcha());
}
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
const game = await c.gameLogin(acc, email);
await c.openLobby(game);
const conn = c.connection;

for (const item of [408070007, 408080002, 408070003, 408070006]) {
  try {
    const levels = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(item), 20000));
    console.log(`item ${item}:`, JSON.stringify(levels.slice(0, 6)));
  } catch (e) { console.log(`item ${item}: err ${e.message}`); }
}
conn.close();
process.exit(0);
