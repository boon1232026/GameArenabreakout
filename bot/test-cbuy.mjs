import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, decodeContactBuy, decodePushItems, contactShopPayload, contactDetailPayload, contactBuyPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
// หา koen offer ถูก ๆ
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
let offer = null;
outer: for (const cid of cts) for (const tab of [0,1]) {
  try {
    for (const e of decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000))) {
      const k = e.costs.find(x=>x.item===MARKET_KIND);
      if (k && e.costs.length===1 && k.qty<800) { offer={cid,...e,price:k.qty}; break outer; }
    }
  } catch {}
}
console.log('offer:', JSON.stringify(offer,(k,v)=>typeof v==="bigint"?String(v):v));
const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(offer.shopId, offer.price), 10000));
console.log('detail:', JSON.stringify(d,(k,v)=>typeof v==="bigint"?String(v):v));
const mark = conn.pushes.length;
const res = await conn.request(CMD.CONTACT_BUY, contactBuyPayload(d.offerInstId, 1, offer.price), 15000);
console.log('buy res:', res.toString('hex').slice(0,60));
for (let w=1; w<=3; w++) {
  await new Promise(r=>setTimeout(r,2000));
  const ps = conn.pushes.slice(mark);
  console.log(`[w${w}] pushes=${ps.length}`);
  for (const p of ps) {
    let items='';
    try { items = decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}`).join('|'); } catch{}
    console.log(`  0x${p.message.toString(16)} ${p.payload.length}B ${items} ${p.payload.toString('hex').slice(0,40)}`);
  }
  try { await conn.request(CMD.MARKET_SETTLE, Wire.integer(1,0), 8000); } catch{}
}
conn.close(); process.exit(0);
