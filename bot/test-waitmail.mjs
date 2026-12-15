import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, decodeMailList, decodePushItems, contactShopPayload, contactDetailPayload, contactBuyPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const WANT = 0; // any offer
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
let offer=null;
outer: for (const cid of cts) for (const tab of [0,1]) {
  try { for (const e of decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000))) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (k && e.costs.length===1) {
      try { const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(e.shopId,k.qty), 8000));
        if (d?.item) { offer={d}; break outer; } } catch{}
    }
  } } catch{}
}
console.log('offer:', JSON.stringify(offer,(k,v)=>typeof v==='bigint'?String(v):v));
const mark = conn.pushes.length;
const res = await conn.request(CMD.CONTACT_BUY, contactBuyPayload(offer.d.offerInstId, 1, offer.d.price||500), 15000);
console.log('buy res:', res.toString('hex'));
// poll ทุก box นาน 40 วิ
for (let w=1; w<=8; w++) {
  await new Promise(r=>setTimeout(r,5000));
  const fresh = conn.pushes.slice(mark).flatMap(p=>{try{return p.message===0x8100001?decodePushItems(p.payload):[]}catch{return[]}})
    .filter(x=>x.op===1);
  const boxCounts = [];
  for (const b of [1,2,3,4,5]) {
    try { const m = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,b),Wire.integer(2,0)), 8000));
      if (m.length) boxCounts.push(`box${b}:${m.length}`); } catch{}
  }
  console.log(`[${w*5}s] pushes:${fresh.map(x=>`${x.item}@${String(x.instanceId).slice(-8)}`).join(',')||'-'} mail:${boxCounts.join(',')||'-'}`);
  if (fresh.some(x=>x.item===offer.d.item)) { console.log('✓ ของมาแล้ว!'); break; }
}
conn.close(); process.exit(0);
