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

const ITEM = 301020004;
const st = (conn.inventory || []).find(x => x.item === ITEM);
console.log('inv:', J(st));
if (!st) { console.log('no item'); process.exit(1); }

const book0 = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(ITEM), 20000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
const mktLow = book0[0].price, qty0 = book0[0].qty;
console.log(`ก่อนขาย: low=${mktLow} qty=${qty0}`);

const payload = marketSellPayload([st], ITEM, mktLow, mktLow);  // ask = market low
try {
  const res = await conn.request(0x8f20020, payload, 20000);
  console.log('sell res:', res.toString('hex'), '→ code:', String(checkSellRes(res)));
} catch (e) { console.log('sell err:', e.message); process.exit(1); }
await new Promise(r => setTimeout(r, 1500));
const book1 = decodeOrderBook(await conn.request(0x8f20032, marketBookPayload(ITEM), 20000))
  .filter(l => l.item === ITEM).sort((a,b)=>a.price-b.price);
const lvl = book1[0];
console.log(`หลังขาย: low=${lvl.price} qty=${lvl.qty}`);
console.log(lvl.qty === qty0 + 1 ? '>>> ✓✓✓ ออเดอร์ขึ้นตลาดจริง! (946→947)' : lvl.qty > qty0 ? `>>> ✓ ขึ้น (qty +${lvl.qty-qty0})` : '>>> qty ไม่เปลี่ยน — ยังไม่ขึ้น?');
conn.close();
process.exit(0);
