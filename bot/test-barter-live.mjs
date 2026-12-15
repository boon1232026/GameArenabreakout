import * as Wire from './wire.mjs';
import { ArenaClient, decodeContactShop, contactShopPayload, CMD, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login ret', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
console.log('inv', inv.length);
const res = await conn.request(CMD.CONTACT_SHOP, contactShopPayload(6, 0), 10000);
const offers = decodeContactShop(res);
const barter = offers.filter(o=>!(o.costs.length===1 && o.costs[0].item===MARKET_KIND));
console.log('barter offers:', barter.length);
let shown=0, best=null;
for (const o of barter) {
  const need = o.costs.map(c=>`${c.item}×${c.qty}`).join('+');
  const haveParts = o.costs.map(c=>{
    const mine = inv.filter(x=>x.item===c.item);
    const total = mine.reduce((s,x)=>s+x.count,0);
    return { c, mine, total };
  });
  const missing = haveParts.filter(h=>h.total < h.c.qty);
  if (missing.length===0) {
    console.log(`COMPLETE shopId=${o.shopId} get ${o.item}×${o.itemQty} pay ${need}`);
    if (!best) best={o, haveParts};
  } else if (shown<8) {
    shown++;
    console.log(`need ${need} | missing: ${missing.map(h=>`${h.c.item}(${h.total}/${h.c.qty})`).join(',')}`);
  }
}
if (best) {
  const { o, haveParts } = best;
  const mats = haveParts.map(h=>({instId:h.mine[0].instanceId, itemId:h.c.item}));
  console.log(`\nTRY EXCHANGE shopId=${o.shopId}: pay`, mats.map(m=>`${m.itemId} inst=${m.instId}`).join(' | '));
  const req = Wire.concat(
    Wire.integer(2, 1),
    ...mats.map(m=>Wire.blob(3, Wire.concat(
      Wire.integer(1, m.instId), Wire.integer(2, 1), Wire.integer(3, 0), Wire.integer(4, m.itemId)))),
    Wire.integer(1, o.shopId));
  try {
    const r = await conn.request(CMD.CONTACT_DETAIL, req, 10000);
    console.log('RES', r.length+'B', r.toString('hex').slice(0,120));
    const dump=(b,d)=>{try{for(const f of Wire.fields(b)){
      if(f.wire===2&&f.bytes.length){console.log(" ".repeat(d)+`f${f.number}{}`);dump(f.bytes,d+2)}
      else console.log(" ".repeat(d)+`f${f.number}=${f.value}`)}}catch(e){console.log("(raw "+b.toString("hex").slice(0,80)+")")}};
    dump(r,2);
  } catch(e){ console.log('err', e.message.slice(0,80)); }
}
conn.close(); process.exit(0);
