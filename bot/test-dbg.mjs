import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload, contactDetailPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
console.log('contacts:', cts.join(','));
let n=0;
for (const cid of cts) for (const tab of [0,1]) {
  let entries=[];
  try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000)); }
  catch(e){ console.log(`shop ${cid}/${tab} ERR: ${e.message.slice(0,50)}`); continue; }
  console.log(`cid${cid} tab${tab}: ${entries.length} entries`);
  for (const e of entries.slice(0,3)) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (!k || e.costs.length!==1) continue;
    n++;
    try { const r = await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(e.shopId,k.qty), 8000);
      console.log(`  shopId=${e.shopId}@${k.qty} → ${r.length}B ${r.toString('hex').slice(0,50)}`); }
    catch(err){ console.log(`  shopId=${e.shopId}@${k.qty} → ${err.message.slice(0,50)}`); }
  }
}
console.log('koen entries checked:', n);
conn.close(); process.exit(0);
