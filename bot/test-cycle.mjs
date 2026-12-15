import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketBuyStackPayload, decodeBuyStackRes,
         decodeMailList, marketSellPayload, checkSellRes, decodePushItems } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);

const ITEM = 408080002;  // เหรียญที่ระบบเคยซื้อ — fungible
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
console.log('book:', J(book.slice(0,5)));
const low = book[0].price, next = book.find(l=>l.price>low)?.price;
console.log(`low=${low} next=${next}`);

// ซื้อ 1 ชิ้น
const pushMark = conn.pushes.length;
const res = decodeBuyStackRes(await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low + 1), 15000));
console.log('buy res:', J(res));

// รอเมล + claim box 3
for (let w = 0; w < 4; w++) {
  await new Promise(r=>setTimeout(r, 2000));
  const mails = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,3), Wire.integer(2,0)), 15000));
  console.log(`[mail] box3 = ${mails.length} ฉบับ`);
  if (mails.length) {
    const cr = await conn.request(CMD.MAIL_CLAIM, Wire.concat(Wire.integer(1,3), Wire.integer(2,0), Wire.integer(3,1), Wire.integer(4,0)), 15000);
    console.log('claim res:', cr.length + 'B');
    break;
  }
}
// หา instanceId ใหม่จาก pushes
const fresh = conn.pushes.slice(pushMark).flatMap(p => { try { return decodePushItems(p.payload); } catch { return []; } }).filter(x => x.item === ITEM);
console.log('fresh instanceIds:', J(fresh));
if (!fresh.length) { console.log('ไม่มีของเข้า — จบ'); process.exit(1); }

// ขายต่อที่ next-1
const sellAt = next - 1;
const sres = await conn.request(CMD.MARKET_SELL, marketSellPayload([fresh[0]], ITEM, sellAt, next), 15000);
console.log('sell res:', sres.toString('hex'), '→ code', String(checkSellRes(sres)));
await new Promise(r=>setTimeout(r,1000));
const book2 = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
console.log('book หลังขาย:', J(book2.slice(0,5)));
console.log(`>>> มี level @${sellAt}?`, book2.some(l=>l.price===sellAt) ? 'YES ✓✓✓ ขายขึ้นตลาดจริง!' : 'no');
conn.close();
process.exit(0);
