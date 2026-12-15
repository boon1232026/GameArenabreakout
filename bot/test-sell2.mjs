import fs from 'fs';
import * as Wire from './wire.mjs';
import { ArenaClient, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);

// MY_ORDERS
const mo = await conn.request(0x8f20022, Buffer.alloc(0), 20000);
const mf = [...Wire.fields(mo)];
let orderCnt = 0;
const items = [];
for (const f of mf) {
  if (f.number === 5 && f.wire === 2) { orderCnt++; const e=[...Wire.fields(f.bytes)]; items.push(Number(Wire.number(e,1))); }
}
console.log('MY_ORDERS:', orderCnt, 'orders →', J(items));

// ลองขายหลาย item + หลายราคา
const inv = (conn.inventory || []).filter(x => x.container === '0');
console.log('storage items:', inv.length);
for (const st of inv.slice(0, 6)) {
  try {
    const lv = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 20000))
      .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
    if (!lv.length) { console.log(`${st.item}: no book — skip`); continue; }
    const low = lv[0].price, ask = Math.max(1, low - 1);
    try {
      const res = await conn.request(0x8f20020, marketSellPayload([st], st.item, ask, low), 15000);
      const code = String(checkSellRes(res));
      console.log(`${st.item} @${ask}: OK code=${code}`);
      // verify book
      await new Promise(r=>setTimeout(r,800));
      const lv2 = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 15000))
        .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
      console.log('   book low now:', lv2[0]?.price, 'x', lv2[0]?.qty);
      break; // success → stop
    } catch (e) { console.log(`${st.item} @${ask}: ${e.message}`); }
  } catch (e) { console.log(`${st.item}: book err ${e.message}`); }
}
conn.close();
process.exit(0);
