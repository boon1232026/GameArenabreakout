import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password, settleCmd] = process.argv.slice(2);
const ITEM = 408050007;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
await new Promise(r=>setTimeout(r,1200));
let inst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = [...Wire.fields(f.bytes)];
    if (e.find(t=>t.number===2)?.value !== 1n) continue;
    const idf = [...Wire.fields(e.find(t=>t.number===1&&t.wire===2).bytes)].find(t=>t.number===1&&t.wire===2);
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) inst = Wire.number(il,2);
  }
}
console.log('inst:', String(inst), '| settle cmd:', settleCmd);
try { const r = await conn.request(parseInt(settleCmd), Wire.integer(1,0), 8000);
  console.log('res:', r.length, 'B', r.toString('hex').slice(0,60)); }
catch(e){ console.log('settle:', e.message.slice(0,40)); }
try {
  await conn.request(CMD.MARKET_SELL, marketSellPayload([{instanceId: inst, count:1}], ITEM, low, low), 10000);
  console.log('✓✓ SOLD');
} catch(e){ console.log('sell:', e.message.slice(0,45)); }
conn.close(); process.exit(0);
