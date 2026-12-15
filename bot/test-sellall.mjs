import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
console.log('inventory:', (conn.inventory||[]).length, 'items');
for (const x of (conn.inventory||[]).slice(0, 15)) {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(x.item), 10000))
    .filter(l=>l.item===x.item).sort((a,b)=>a.price-b.price)[0]?.price;
  if (!low) { console.log(`  ${x.item} cont=${String(x.container).slice(-4)}: no market`); continue; }
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], x.item, low, low), 10000);
    console.log(`  ✓ SOLD ${x.item} cont=${String(x.container).slice(-4)} @${low}`);
  } catch(e){ console.log(`  ${x.item} cont=${String(x.container).slice(-4)} @${low}: ${e.message.slice(0,40)}`); }
}
conn.close(); process.exit(0);
