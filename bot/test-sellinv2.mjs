import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
// ของที่เพิ่งซื้อจากสายข่าว
const WANT = [202030006, 202100002, 202040002];
for (const x of (conn.inventory||[]).filter(x=>WANT.includes(x.item))) {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(x.item), 12000))
    .filter(l=>l.item===x.item).sort((a,b)=>a.price-b.price)[0]?.price;
  if (!low) { console.log(`${x.item}: no market`); continue; }
  try {
    await conn.request(CMD.MARKET_SELL, marketSellPayload([x], x.item, low, low), 12000);
    console.log(`✓✓ SOLD ${x.item} @${low}`);
  } catch(e){ console.log(`${x.item} inst=${String(x.instanceId).slice(-6)}: ${e.message.slice(0,45)}`); }
}
conn.close(); process.exit(0);
