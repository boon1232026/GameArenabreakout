import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 408050005;
const login = async () => {
  const c = new ArenaClient();
  let acc = await c.accountLogin(email, password, null);
  if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
  if (acc.ret !== 0) process.exit(1);
  await c.openLobby(await c.gameLogin(acc, email));
  return c;
};
let c = await login();
let conn = c.connection;
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price);
const low = book[0]?.price;
const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
await new Promise(r=>setTimeout(r,1500));
let pushInst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = [...Wire.fields(f.bytes)];
    if (e.find(t=>t.number===2)?.value !== 1n) continue;
    const idf = [...Wire.fields(e.find(t=>t.number===1&&t.wire===2).bytes)].find(t=>t.number===1&&t.wire===2);
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) pushInst = Wire.number(il,2);
  }
}
console.log('push inst:', String(pushInst));
conn.close(); await new Promise(r=>setTimeout(r,2000));

// relogin → ดู instId จริงในคลัง + เมล
c = await login(); conn = c.connection;
const inv = (conn.inventory||[]).filter(x=>x.item===ITEM);
console.log('inventory:', inv.map(x=>`inst ${String(x.instanceId)} cont ${String(x.container)} x${x.count}`).join(' | ') || 'NONE');
// เช็กเมลตลาด
const mail = await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,3),Wire.integer(2,0)), 12000);
console.log('mail box3:', mail.length, 'B');
const invInst = inv.find(x=>String(x.container)!=='0')?.instanceId || inv[0]?.instanceId;
if (!invInst) { console.log('ไม่มีของในคลัง'); process.exit(0); }
try {
  const sres = await conn.request(CMD.MARKET_SELL,
    marketSellPayload([{instanceId: invInst, count: 1}], ITEM, low, low), 12000);
  console.log(`✓✓ SOLD @${low} inst=${String(invInst).slice(-8)}`);
} catch(e){ console.log('sell:', e.message.slice(0,50)); }
conn.close(); process.exit(0);
