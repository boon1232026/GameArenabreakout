import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const myOrders = async (tag) => {
  const r = await conn.request(0x8f20022, Buffer.alloc(0), 12000);
  const o = decodeMyOrders(r);
  console.log(`${tag}: ${o.length} pending → ${o.map(x => x.item).join(', ')}`);
  return o;
};
await myOrders('baseline');
// sequência do cliente real: 0x8f20041 → MY_ORDERS → 0x8f20014(vazio)
try { const r = await conn.request(0x8f20041, Buffer.alloc(0), 10000); console.log('0x8f20041:', r.length + 'B'); } catch (e) { console.log('0x8f20041:', e.message.slice(0, 50)); }
await myOrders('após 0x8f20041');
try { const r = await conn.request(0x8f20014, Buffer.alloc(0), 10000); console.log('0x8f20014 vazio:', r.length + 'B'); } catch (e) { console.log('0x8f20014 vazio:', e.message.slice(0, 50)); }
await myOrders('após 0x8f20014 vazio');
// tenta vender um pending
const item = 408080002;
const st = (conn.inventory || []).find(x => x.item === item);
if (st) {
  const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item), 12000))
    .filter(l => l.item === item).sort((a, b) => a.price - b.price)[0]?.price;
  try {
    checkSellRes(await conn.request(CMD.MARKET_SELL, marketSellPayload([st], item, low, low), 10000));
    console.log(`sell ${item}: ✓ SOLD @${low}`);
  } catch (e) { console.log(`sell ${item}: ${e.message.slice(0, 50)}`); }
}
conn.close(); process.exit(0);
