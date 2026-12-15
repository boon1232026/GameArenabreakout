import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, decodeOrderBook, contactShopPayload, contactDetailPayload, marketBookPayload, MARKET_KIND } from './arena.mjs';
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
let n=0, detOk=0, detFail=0, bookOk=0;
for (const cid of cts) for (const tab of [0,1]) {
  let entries=[];
  try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000)); } catch(e){ console.log(`shop ${cid}/${tab}: ${e.message.slice(0,40)}`); continue; }
  for (const e of entries) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (!k || e.costs.length!==1) continue;
    n++;
    let item=null;
    try { const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(e.shopId,k.qty), 8000));
      if (d?.item) { item=d.item; detOk++; } } catch(err){ detFail++; if(detFail<=3) console.log(`detail ${e.shopId}: ${err.message.slice(0,45)}`); }
    if (!item) continue;
    try { const lv = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item), 8000))
        .filter(l=>l.item===item).sort((a,b)=>a.price-b.price);
      if (lv[0]) { bookOk++; if (bookOk<=8) console.log(`  ${item}: offer ${k.qty} vs low ${lv[0].price}`); } }
    catch(err){ if(n<10) console.log(`book ${item}: ${err.message.slice(0,40)}`); }
  }
}
console.log(`\nkoen offers=${n} detailOk=${detOk} detailFail=${detFail} bookOk=${bookOk}`);
conn.close(); process.exit(0);
