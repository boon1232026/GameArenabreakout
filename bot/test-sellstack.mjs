// ทดสอบ SELL_STACK variants กับกระสุนกองจริงในคลัง — node bot/test-sellstack.mjs email pass
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, marketBookPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const st = (conn.inventory || []).find((x) => Math.floor(x.item / 1e6) === 202 && x.count >= 2);
if (!st) { console.log('ไม่มีกองกระสุนในคลัง'); process.exit(0); }
console.log(`stack: item=${st.item} inst=${st.instanceId} count=${st.count} cont=${st.container} col=${st.col} row=${st.row}`);
const book = await conn.request(CMD.MARKET_BOOK, marketBookPayload(st.item), 12000);
const low = decodeOrderBook(book).filter((l) => l.item === st.item).sort((a, b) => a.price - b.price)[0]?.price;
const px = (low || 20) - 1;
const qty = 1; // ขายแค่ 1 นัดทดสอบ
const fee = 8;
const spec = (orderPcap) => orderPcap
  ? Wire.concat(Wire.integer(2, qty), Wire.integer(3, px), Wire.integer(4, 403010001), Wire.blob(5, Wire.concat(Wire.integer(2, 0), Wire.integer(3, qty), Wire.integer(1, 0))), Wire.integer(6, 1), Wire.integer(7, 0), Wire.integer(1, st.item), Wire.integer(8, fee))
  : Wire.concat(Wire.integer(2, qty), Wire.integer(3, px), Wire.integer(4, 403010001), Wire.integer(6, 1), Wire.integer(7, 0), Wire.integer(8, fee), Wire.integer(1, st.item), Wire.blob(5, Wire.concat(Wire.integer(2, 0), Wire.integer(3, qty), Wire.integer(1, 0))));
const variants = [
  ['A ปัจจุบัน (f5.f2=0)', Wire.blob(1, Wire.concat(Wire.integer(2, 0), Wire.blob(3, spec(false)), Wire.integer(1, st.instanceId)))],
  ['B +f6{f3:item,f4:1,f1:inst}', Wire.blob(1, Wire.concat(Wire.integer(2, 0), Wire.blob(3, spec(true)), Wire.integer(1, st.instanceId), Wire.blob(6, Wire.concat(Wire.integer(3, st.item), Wire.integer(4, 1), Wire.integer(1, st.instanceId)))))],
  ['C +f6{f3:item,f4:qty,f1:inst}', Wire.blob(1, Wire.concat(Wire.integer(2, 0), Wire.blob(3, spec(true)), Wire.integer(1, st.instanceId), Wire.blob(6, Wire.concat(Wire.integer(3, st.item), Wire.integer(4, qty), Wire.integer(1, st.instanceId)))))],
  ['D field order ตาม pcap ไม่มี f6', Wire.blob(1, Wire.concat(Wire.integer(2, 0), Wire.blob(3, spec(true)), Wire.integer(1, st.instanceId)))],
];
for (const [tag, pl] of variants) {
  try {
    const r = await conn.request(CMD.MARKET_SELL_STACK, pl, 10000);
    checkSellRes(r);
    console.log(`${tag}: ✓ SOLD @${px} — hex ${r.toString('hex').slice(0, 60)}`);
    break;
  } catch (e) { console.log(`${tag}: ${e.message.slice(0, 60)}`); }
}
conn.close(); process.exit(0);
