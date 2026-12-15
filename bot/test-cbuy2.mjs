import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, decodePushItems, contactShopPayload, contactDetailPayload, contactBuyPayload, marketBookPayload, decodeOrderBook, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
// หา offer กำไร (301010101 @500)
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
let offer=null;
outer: for (const cid of cts) for (const tab of [0,1]) {
  try { for (const e of decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000))) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (k && e.costs.length===1) {
      try { const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(e.shopId,k.qty), 8000));
        if (d?.item===301010101) { offer={shopId:e.shopId,price:k.qty,d}; break outer; } } catch{}
    }
  } } catch{}
}
console.log('offer:', JSON.stringify(offer,(k,v)=>typeof v==='bigint'?String(v):v));
const mark = conn.pushes.length;
const res = await conn.request(CMD.CONTACT_BUY, contactBuyPayload(offer.d.offerInstId, 1, offer.price), 15000);
console.log('buy res:', res.toString('hex'));
await new Promise(r=>setTimeout(r,2500));
for (const p of conn.pushes.slice(mark)) {
  let items='';
  try { items = decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}x${x.count}`).join('|'); } catch{}
  console.log(`push 0x${p.message.toString(16)} ${p.payload.length}B ${items}`);
  if (p.message===0x8100001) console.log('   hex:', p.payload.toString('hex').slice(0,120));
}
conn.close(); process.exit(0);
