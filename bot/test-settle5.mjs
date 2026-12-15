import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes, decodeInventory } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const item = 408080002; // pending + -89120
const st = (conn.inventory || []).find(x => x.item === item);
console.log('inventory entry:', st ? `inst=${st.instanceId} cnt=${st.count}` : 'ไม่มีในคลัง');
const trySell = async (tag) => {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item), 12000))
    .filter(l => l.item === item).sort((a, b) => a.price - b.price)[0]?.price;
  try {
    checkSellRes(await conn.request(CMD.MARKET_SELL, marketSellPayload([st], item, low, low), 10000));
    console.log(`${tag}: ✓ SOLD @${low}`); return true;
  } catch (e) { console.log(`${tag}: ${e.message.slice(0, 45)}`); return false; }
};
// ก่อนอะไรเลย
if (st) await trySell('baseline');
// variants
const tries = [
  ['settle f1=itemId', CMD.MARKET_SETTLE, Wire.integer(1, item)],
  ['settle f1=1', CMD.MARKET_SETTLE, Wire.integer(1, 1)],
  ['settle f1=6', CMD.MARKET_SETTLE, Wire.integer(1, 6)],
  ['MY_ORDERS_DETAIL 0x8f20030 empty', 0x8f20030, Buffer.alloc(0)],
  ['MY_ORDERS_DETAIL f1=item', 0x8f20030, Wire.integer(1, item)],
  ['0x8f2001c empty', 0x8f2001c, Buffer.alloc(0)],
  ['0x8f2001d empty', 0x8f2001d, Buffer.alloc(0)],
];
for (const [tag, op, pl] of tries) {
  try {
    const r = await conn.request(op, pl, 10000);
    console.log(`${tag} → ${r.length}B ${r.toString('hex').slice(0, 80)}`);
  } catch (e) { console.log(`${tag} → ${e.message.slice(0, 45)}`); }
  if (st) await trySell('  sell after');
}
conn.close(); process.exit(0);
