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
// settle + MY_ORDERS ดู pending
try { const r = await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 8000); console.log('settle:', r.length,'B'); } catch(e){ console.log('settle:', e.message.slice(0,40)); }
try { const mo = await conn.request(0x8f20022, Wire.integer(1,0), 8000); console.log('myorders:', mo.length,'B', mo.toString('hex').slice(0,80)); } catch(e){ console.log('myorders:', e.message.slice(0,40)); }
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
let ok=0, fail=0;
for (const cid of cts) for (const tab of [0,1]) {
  let entries=[];
  try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000)); } catch{ continue; }
  for (const e of entries.slice(0,5)) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (!k || e.costs.length!==1) continue;
    try { const r = await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(e.shopId,k.qty), 8000);
      if (r.length>20) { ok++; if (ok<=5) console.log(`OK ${e.shopId}: ${r.toString('hex').slice(0,60)}`); }
      else fail++;
    } catch{ fail++; }
  }
}
console.log(`detail ok=${ok} fail=${fail}`);
conn.close(); process.exit(0);
