import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const now = Math.floor(Date.now()/1000);
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
for (const cid of cts) for (const tab of [0,1]) {
  let entries=[];
  try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000)); } catch{ continue; }
  const koen = entries.filter(e=>e.costs.length===1 && e.costs[0].item===MARKET_KIND);
  if (!koen.length) continue;
  const exp = koen.map(e=>e.expiry ? (e.expiry-now)+'s' : 'none');
  console.log(`cid${cid} tab${tab}: ${koen.length} koen offers | expiries: ${exp.slice(0,8).join(',')}`);
}
conn.close(); process.exit(0);
