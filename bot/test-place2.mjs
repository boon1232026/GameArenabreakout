import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodePushItems, decodeMailList, decodeContactShop, contactShopPayload,
  decodeContactDetail, contactDetailPayload, decodeContactBuy, contactBuyPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;

// 1) หา offer เงินสดถูกสุดของดิค
const entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(6,0),10000));
const koenOffers = entries.filter(e=>e.item&&e.costs.length===1&&e.costs[0].item===403010001).sort((a,b)=>a.costs[0].qty-b.costs[0].qty);
console.log(`koen offers: ${koenOffers.length}, cheapest ${koenOffers[0]?.shopId} @${koenOffers[0]?.costs[0].qty}`);
let o=null,d=null;
for (const cand of koenOffers.slice(0,40)) {
  let dd=null;
  try { dd = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(cand.shopId, cand.costs[0].qty),8000)); } catch(e){}
  if (dd?.offerInstId) { o=cand; d=dd; break; }
}
if (!d) { console.log("no offer with stock"); process.exit(0); }
console.log(`detail: item=${d.item} qty=${d.qty} inst=${d.offerInstId} @${o.costs[0].qty}`);
const buy = decodeContactBuy(await conn.request(CMD.CONTACT_BUY, contactBuyPayload(d.offerInstId, 1, o.costs[0].qty),8000));
console.log(`bought paid=${buy.paid}`);

// 2) เคลมเมล
await new Promise(r=>setTimeout(r,1000));
try{await conn.request(CMD.MAIL_CLAIM, Wire.concat(Wire.integer(1,1),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0)),8000);}catch(e){}
await new Promise(r=>setTimeout(r,1500));

// 3) หาของใหม่
const fresh = [];
for (const p of conn.pushes||[]) if (p.message===0x8100001)
  for (const x of decodePushItems(p.payload)) if (x.op===1||x.op===3) fresh.push(x);
console.log("fresh:", fresh.map(x=>`${x.item}#${x.instanceId}×${x.count}`).join(", ")||"none");

// 4) ลองขายตรง (ควรได้ -89112 ถ้ายังไม่ลงกริด)
const x0 = fresh[0];
if (x0) {
  try {
    const r = await conn.request(0x8f20020, Wire.concat(
      Wire.blob(1,Wire.concat(Wire.integer(1,x0.instanceId),Wire.integer(2,1),Wire.integer(3,x0.item))),
      Wire.integer(4,999999), Wire.integer(5,999999), Wire.integer(6,403010001)), 8000);
    const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
    console.log("direct sell:", err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):"OK");
  } catch(e){console.log("direct sell err:",e.message.slice(0,50));}

  // 5) วางลงกริด แล้วขายอีกที
  const used=new Set((conn.inventory||[]).filter(x=>x.row!==undefined).map(x=>x.row*10+x.col));
  let cell=350; while(used.has(cell))cell++;
  const col=cell%10,row=(cell-col)/10;
  const req=Wire.concat(Wire.integer(2,x0.instanceId),Wire.blob(3,Wire.concat(
    Wire.integer(1,0),Wire.integer(2,0),Wire.integer(3,1),
    Wire.blob(4,Wire.concat(Wire.integer(1,col),Wire.integer(2,row))),
    Wire.integer(5,x0.item),Wire.integer(6,x0.count))));
  try{
    const r=await conn.request(0x8000014,req,8000);
    const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
    console.log(`place → (${col},${row}):`, err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):"SUCCESS", `res=${r.length}B`);
  }catch(e){console.log("place err:",e.message.slice(0,50));}
}
conn.close(); process.exit(0);
