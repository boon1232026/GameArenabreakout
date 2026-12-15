import fs from 'fs';
import * as Wire from './wire.mjs';
import { ArenaClient, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);

const inv = conn.inventory || [];
console.log('total inv:', inv.length);
const byCont = {};
for (const x of inv) byCont[String(x.container)] = (byCont[String(x.container)]||0)+1;
console.log('by container:', J(byCont));
// try selling ANY item with a book
for (const st of inv) {
  if (!['0','1','2'].includes(String(st.container))) continue;
  try {
    const lv = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 15000))
      .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
    if (!lv.length) { console.log(`${st.item}: no book`); continue; }
    const low = lv[0].price, ask = Math.max(1, low - 1);
    const res = await conn.request(0x8f20020, marketSellPayload([st], st.item, ask, low), 15000);
    console.log(`${st.item} @${ask}: res`, res.toString('hex'), '→', String(checkSellRes(res)));
    await new Promise(r=>setTimeout(r,800));
    const lv2 = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 15000))
      .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
    console.log('   book low now:', J(lv2.slice(0,3)));
    break;
  } catch (e) { console.log(`${st.item}: ${e.message}`); }
}
conn.close();
process.exit(0);
