import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const ITEM = 408050003;
const full = (buf) => {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const entry = [...Wire.fields(f.bytes)];
    const e1 = entry.find(t=>t.number===1 && t.wire===2);
    const op = entry.find(t=>t.number===2)?.value;
    if (!e1) continue;
    const idm = [...Wire.fields(e1.bytes)];
    const idf = idm.find(t=>t.number===1 && t.wire===2);
    const meta = idm.find(t=>t.number===2 && t.wire===2);
    let cont = '-';
    if (meta) { const c5=[...Wire.fields(meta.bytes)].find(t=>t.number===5&&t.wire===2);
      if (c5) cont = [...Wire.fields(c5.bytes)].map(x=>x.value).join(','); }
    if (idf) { const il=[...Wire.fields(idf.bytes)];
      out.push(`${Wire.number(il,1)}@${String(Wire.number(il,2)).slice(-6)} c${cont} op${op}`); }
  }
  return out;
};
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
const mark = conn.pushes.length;
const res = await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
console.log('buy res:', res.toString('hex').slice(0,40));
// รอ + dump pushes
for (let w = 1; w <= 3; w++) {
  await new Promise(r=>setTimeout(r,2000));
  const ps = conn.pushes.slice(mark);
  console.log(`\n[w${w}] pushes=${ps.length}`);
  for (const p of ps) {
    const items = p.message===0x8100001 ? full(p.payload).join(' | ') : '';
    console.log(`  0x${p.message.toString(16)} ${p.payload.length}B ${items}`);
  }
}
conn.close(); process.exit(0);
