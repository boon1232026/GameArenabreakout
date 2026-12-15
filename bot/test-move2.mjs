import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const item = 408080002;
const st = (conn.inventory || []).find(x => x.item === item);
console.log(`item=${item} inst=${st.instanceId} cont=${st.container}`);
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(item), 15000))
  .filter(l => l.item === item).sort((a, b) => a.price - b.price)[0]?.price;
const trySell = async (tag) => {
  try {
    const res = await conn.request(CMD.MARKET_SELL, marketSellPayload([st], item, low, low), 12000);
    console.log(`${tag}: ✓ SOLD @${low} code=${String(checkSellRes(res))}`); return true;
  } catch (e) { console.log(`${tag}: ${e.message.slice(0, 45)}`); return false; }
};
await trySell('baseline cont=0');
const moveReq = (inst, item, qty, cont, slot) => Wire.concat(
  Wire.integer(2, inst),
  Wire.blob(3, Wire.concat(Wire.integer(1, 0), Wire.integer(2, 0), Wire.integer(3, 1),
    Wire.blob(4, Wire.concat(Wire.integer(1, cont), Wire.integer(2, slot))),
    Wire.integer(5, item), Wire.integer(6, qty))),
  Wire.integer(1, 0));
for (const dest of [7, 1]) {
  try {
    const r = await conn.request(0x8000014, moveReq(st.instanceId, item, 1, dest, 0), 10000);
    console.log(`move → cont ${dest}: ${r.length}B ok`);
    if (await trySell(`sell após cont=${dest}`)) break;
  } catch (e) { console.log(`move → cont ${dest}: ${e.message.slice(0, 45)}`); }
}
conn.close(); process.exit(0);
