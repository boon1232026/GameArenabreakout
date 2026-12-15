import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 201030609;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
const mark = (c.allPushes||[]).length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low+5), 15000);
for (let w=1; w<=3; w++) {
  await new Promise(r=>setTimeout(r,2000));
  console.log(`[${w*2}s] conn.pushes=${conn.pushes.length} allPushes=${(c.allPushes||[]).length} (mark ${mark})`);
  for (const p of (c.allPushes||[]).slice(mark)) {
    console.log(`  msg=0x${p.message.toString(16)} ${p.payload.length}B hex:${p.payload.toString('hex').slice(0,80)}`);
  }
}
conn.close(); process.exit(0);
