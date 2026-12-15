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

// koen balance = items with item==403010001
const koen = (conn.inventory||[]).filter(x=>x.item===403010001).reduce((s,x)=>s+Number(x.count),0);
console.log('KOEN =', koen.toLocaleString());

let tried = 0;
for (const st of (conn.inventory || [])) {
  if (st.item === 403010001) continue;
  if (tried++ > 40) break;
  let lv;
  try {
    lv = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 12000))
      .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
  } catch { continue; }
  if (!lv?.length) continue;
  const low = lv[0].price;
  try {
    const res = await conn.request(0x8f20020, marketSellPayload([st], st.item, low, low), 15000);
    const code = String(checkSellRes(res));
    console.log(`✓ ${st.item} inst=${st.instanceId} @${low}: OK code=${code}`);
    await new Promise(r=>setTimeout(r,1000));
    const lv2 = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(st.item), 15000))
      .filter(l => l.item === st.item).sort((a,b)=>a.price-b.price);
    console.log('   book now:', J(lv2.slice(0,4)));
    break;
  } catch (e) { console.log(`✗ ${st.item} @${low}: ${e.message}`); }
}
conn.close();
process.exit(0);
