// ขายของ "ของเดิม" ในคลังบัญชีที่ไม่เคยซื้อผ่านบอท → แยก bound vs state
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const koen = (conn.inventory||[]).filter(x=>x.item===403010001).reduce((s,x)=>s+Number(x.count),0);
console.log('KOEN =', koen.toLocaleString(), '| items:', (conn.inventory||[]).length);
let tried = 0;
for (const st of (conn.inventory || [])) {
  if (st.item === 403010001 || tried++ > 30) continue;
  let lv;
  try { lv = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(st.item), 12000))
    .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price); } catch { continue; }
  if (!lv?.length) continue;
  const low = lv[0].price;
  try {
    const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([st], st.item, low, low), 15000);
    console.log(`✓ ${st.item} cont=${st.container} @${low}: OK code=${String(checkSellRes(res))} ← ขายได้!`);
    break;
  } catch (e) { console.log(`✗ ${st.item} cont=${st.container} @${low}: ${e.message.replace('game server replied code ','')}`); }
}
conn.close(); process.exit(0);
