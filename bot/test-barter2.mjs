// full pipeline: หา barter กำไร → ซื้อวัตถุดิบ → แลก → ขายของที่ได้
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail,
         contactShopPayload, contactDetailPayload, contactBuyPayload, decodeContactBuy,
         decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const bookLow = async (item) => {
  const lv = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item), 15000))
    .filter(l => l.item === item).sort((a,b)=>a.price-b.price);
  return lv[0]?.price || 0;
};

// 1) รวม barter offers ทั้งหมด
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0)));
const barters = [];
for (const cid of cts) {
  for (const tab of [0,1]) {
    let es = [];
    try { es = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid, tab))); } catch { continue; }
    for (const e of es) {
      if (e.item && e.costs.length && e.costs.every(x => x.item !== 403010001)) barters.push({ cid, ...e });
    }
  }
}
console.log(`barter offers: ${barters.length}`);

// 2) ประเมินกำไร: ต้นทุน = Σ market low วัตถุดิบ, รายได้ = market low ของรางวัล
const evals = [];
for (const b of barters.slice(0, 30)) {   // จำกัด 30 ตัวแรกเพื่อความไว
  const rewardLow = await bookLow(b.item);
  if (!rewardLow) continue;
  let cost = 0, ok = true;
  const parts = [];
  for (const x of b.costs) {
    const p = await bookLow(x.item);
    if (!p) { ok = false; break; }
    cost += p * x.qty; parts.push(`${x.item}×${x.qty}@${p}`);
  }
  if (!ok) continue;
  const margin = (rewardLow - cost) / cost * 100;
  evals.push({ ...b, rewardLow, cost, margin, parts });
}
evals.sort((a,b)=>b.margin-a.margin);
console.log('top barters:');
for (const e of evals.slice(0,8))
  console.log(`  ${e.item} รับ${e.itemQty} ขาย~${e.rewardLow} | ต้นทุน ${e.cost} (${e.parts.join(' ')}) | margin ${e.margin.toFixed(0)}%`);

// 3) ซื้อวัตถุดิบตัวที่กำไรสุด + แลก
const best = evals.find(e => e.margin > 15);
if (best) {
  console.log(`\n=== แลก ${best.item} (margin ${best.margin.toFixed(0)}%) ===`);
  for (const x of best.costs) {
    const p = await bookLow(x.item);
    try {
      const r = await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(x.item, x.qty, p + 5), 15000);
      console.log(`  bought ${x.item}×${x.qty} @~${p}`);
    } catch(e){ console.log(`  buy ${x.item}: ${e.message}`); }
  }
  // 4) หา offerInstId — barter detail: ลองส่ง cost descriptor
  const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL,
    Wire.concat(Wire.integer(2, 1), Wire.blob(3, Buffer.alloc(0)), Wire.integer(1, best.shopId)), 15000));
  console.log('detail:', J(d));
  if (d?.offerInstId) {
    try {
      const r = decodeContactBuy(await conn.request(CMD.CONTACT_BUY, contactBuyPayload(d.offerInstId, 1, 0), 15000));
      console.log('EXCHANGE:', J(r));
      // 5) หา reward item ใน pushes → ขาย
      await new Promise(r=>setTimeout(r,1500));
      for (const p of conn.pushes.slice(-10)) {
        if (p.message !== 0x8100001) continue;
        for (const f of Wire.fields(p.payload)) {
          if (f.number !== 2 || f.wire !== 2) continue;
          const e1 = [...Wire.fields(f.bytes)].find(t=>t.number===1&&t.wire===2);
          const idf = e1 && [...Wire.fields(e1.bytes)].find(t=>t.number===1&&t.wire===2);
          if (!idf) continue;
          const il = [...Wire.fields(idf.bytes)];
          const it = Number(Wire.number(il,1)), inst = Wire.number(il,2);
          if (it === best.item) {
            try {
              const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([{instanceId:inst,count:1}], it, best.rewardLow, best.rewardLow), 15000);
              console.log(`★★★ SOLD ${it} @${best.rewardLow}: code=${String(checkSellRes(res))}`);
            } catch(e){ console.log(`sell ${it}: ${e.message}`); }
          }
        }
      }
    } catch(e){ console.log('exchange err:', e.message); }
  }
}
conn.close(); process.exit(0);
