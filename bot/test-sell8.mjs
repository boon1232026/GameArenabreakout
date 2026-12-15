import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
const byCont = {};
for (const st of inv) { const k = String(st.container); (byCont[k] ??= []).push(st); }
console.log('containers:', Object.entries(byCont).map(([k,v])=>`${k.slice(0,12)}×${v.length}`).join(' '));
// ลองเฉพาะ cont=1 (คลัง?) ก่อน แล้ว cont อื่นที่ไม่ใช่ 0
for (const st of inv.filter(x => String(x.container) !== '0' && x.item !== 403010001).slice(0, 25)) {
  let lv;
  try { lv = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(st.item), 12000))
    .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price); } catch { continue; }
  if (!lv?.length) continue;
  const low = lv[0].price;
  try {
    const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([st], st.item, low, low), 15000);
    console.log(`✓ ${st.item} cont=${String(st.container).slice(0,10)} @${low}: OK!`);
    break;
  } catch (e) { console.log(`✗ ${st.item} cont=${String(st.container).slice(0,10)} @${low}: ${e.message.replace('game server replied code ','')}`); }
}
conn.close(); process.exit(0);
