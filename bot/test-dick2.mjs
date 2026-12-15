import * as Wire from './wire.mjs';
import { ArenaClient, decodeContactShop, contactShopPayload, CMD, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const res = await conn.request(CMD.CONTACT_SHOP, contactShopPayload(6, 0), 10000);
const offers = decodeContactShop(res);
const koen = offers.filter(o=>o.costs.length===1 && o.costs[0].item===MARKET_KIND);
const barter = offers.filter(o=>!(o.costs.length===1 && o.costs[0].item===MARKET_KIND));
console.log(`dick: ${offers.length} offers — koen=${koen.length} barter=${barter.length}`);
for (const o of barter.slice(0,12)) {
  console.log(`  shopId=${o.shopId} get ${o.item}×${o.itemQty} pay ${o.costs.map(c=>`${c.item}×${c.qty}`).join("+")}`);
}
for (const o of koen.slice(0,5)) {
  console.log(`  [koen] shopId=${o.shopId} get ${o.item}×${o.itemQty} pay ${o.costs[0].qty}`);
}
conn.close(); process.exit(0);
