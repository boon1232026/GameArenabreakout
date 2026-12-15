import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 408050005;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price);
const low = book[0]?.price;
console.log('book low:', low);

const mark = conn.pushes.length;
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 5), 15000);
await new Promise(r=>setTimeout(r,1500));
let realInst = null;
for (const p of conn.pushes.slice(mark)) {
  if (p.message !== 0x8100001) continue;
  for (const f of Wire.fields(p.payload)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = [...Wire.fields(f.bytes)];
    if (e.find(t=>t.number===2)?.value !== 1n) continue;
    const idf = [...Wire.fields(e.find(t=>t.number===1&&t.wire===2).bytes)]
      .find(t=>t.number===1&&t.wire===2);
    const il = [...Wire.fields(idf.bytes)];
    if (Number(Wire.number(il,1)) === ITEM) realInst = Wire.number(il,2);
  }
}
console.log('inst:', String(realInst));

const trySell = async (tag) => {
  try {
    const sres = await conn.request(CMD.MARKET_SELL,
      marketSellPayload([{instanceId: realInst, count: 1}], ITEM, low, low), 12000);
    console.log(`${tag}: ✓ SOLD code=${String(checkSellRes(sres))}`); return true;
  } catch(e){ console.log(`${tag}: ${e.message.slice(0,40)}`); return false; }
};
// ลอง sync storage ด้วย 0x8100003 (replay จาก capture)
const storReq = Buffer.from('1214010a103088a5cd9da9fde49a011a00', 'hex');
try { const r = await conn.request(0x8100003, storReq, 10000);
  console.log('0x8100003:', r.length, 'B', r.toString('hex').slice(0,50)); }
catch(e){ console.log('0x8100003:', e.message.slice(0,40)); }

for (let i = 1; i <= 6; i++) {
  await new Promise(r=>setTimeout(r,5000));
  if (await trySell(`t+${i*5}s`)) break;
}
conn.close(); process.exit(0);
