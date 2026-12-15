import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, contactShopPayload, contactDetailPayload, contactBuyPayload, decodeContactBuy } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const have = new Map();
for (const st of conn.inventory||[]) have.set(st.item, (have.get(st.item)||0) + st.count);

const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0)));
console.log('contacts:', J(cts));
// ดู shop ทุก contact/tab หา barter offer (cost = items ไม่ใช่ koen)
const barters = [];
for (const cid of cts) {
  for (const tab of [0,1]) {
    let es = [];
    try { es = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid, tab))); } catch(e){ continue; }
    for (const e of es) {
      if (e.costs.some(x => x.item !== 403010001)) barters.push({ cid, shopId: e.shopId, costs: e.costs.map(x=>`${x.item}×${x.qty}`).join('+') });
    }
  }
}
console.log(`barter offers: ${barters.length}`);
for (const b of barters.slice(0,10)) {
  const parts = b.costs.split('+').map(s => { const [i,q] = s.split('×').map(Number); return { i, q }; });
  const canDo = parts.every(p => (have.get(p.i)||0) >= p.q);
  console.log(`  cid=${b.cid} shop=${b.shopId} cost=${b.costs} ${canDo?'✓ มีของครบ':'✗ ของไม่พอ'}`);
}
const b = barters.find(b => b.costs.split('+').every(s => { const [i,q]=s.split('×').map(Number); return (have.get(i)||0)>=q; }));
if (b) {
  console.log('\n=== ลองแลก shop', b.shopId, '===');
  const cost = b.costs.split('+').map(s=>{const[i,q]=s.split('×').map(Number);return{item:i,qty:q}});
  // detail ต้องส่ง price — barter อาจส่ง 0 หรือต้องส่ง item cost
  try {
    const d = decodeContactDetail(await conn.request(CMD.CONTACT_DETAIL, contactDetailPayload(b.shopId, 0), 15000));
    console.log('detail:', J(d));
  } catch(e){ console.log('detail err:', e.message); }
}
conn.close(); process.exit(0);
