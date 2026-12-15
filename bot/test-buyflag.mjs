import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, decodePushItems, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password, itemIdS] = process.argv.slice(2);
const ITEM = Number(itemIdS || 301020018);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const P = (...f)=>Wire.concat(...f);
const dump = (b,d=0,out=[]) => { try{for(const f of Wire.fields(b)){ if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`); dump(f.bytes,d+2,out); out.push(' '.repeat(d)+'}'); } else out.push(' '.repeat(d)+`f${f.number}=${BigInt.asIntN(64,f.value)}`); }}catch(e){out.push('RAW '+b.toString('hex').slice(0,100));} return out.join('\n'); };

// หา book ของ item → kind + cheapest
const book = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 10000));
console.log('book:', JSON.stringify(book.slice(0,5)));
if (!book.length) { console.log('no listings'); process.exit(0); }
const cheapest = book[0].price;
// ดึง kind ดิบจาก response
const raw = await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 10000);
let kind = 0;
for (const f of Wire.fields(raw)) { if (f.number===3&&f.wire===2){ const e=Wire.fields(f.bytes); kind=Number(Wire.number(e,13)); break; } }
console.log(`cheapest=${cheapest} kind=${kind}`);

// ซื้อแบบ client จริง: {f1:item, f2:1, f3:price, f4:kind} — ไม่มี f6
const mark = conn.pushes.length;
const res = await conn.request(CMD.MARKET_BUY_STACK, P(
  Wire.integer(1,ITEM), Wire.integer(2,1), Wire.integer(3,cheapest+1), Wire.integer(4,kind)), 12000);
console.log('buy res:', dump(res).slice(0,300));

await new Promise(r=>setTimeout(r,1500));
for (const p of conn.pushes.slice(mark)) {
  if (p.message === 0x8100001) {
    console.log(`\nINV_PUSH ${p.payload.length}B:`);
    console.log(dump(p.payload).slice(0,700));
  }
}
conn.close(); process.exit(0);
