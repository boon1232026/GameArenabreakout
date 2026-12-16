import * as fs from 'fs';
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
process.env.DUMP_LOGIN = '/tmp/mari_login.bin';
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
// parse raw → หา item ที่มี slm.f6 > 0
const buf = fs.readFileSync('/tmp/mari_login.bin');
const f4 = Wire.fields(buf).find(t => t.number === 4 && t.wire === 2);
const cands = [];
for (const e of Wire.fields(f4.bytes)) {
  if (e.number !== 2 || e.wire !== 2) continue;
  const it = Wire.fields(e.bytes);
  const idm = it.find(t => t.number === 1 && t.wire === 2); if (!idm) continue;
  const idf = Wire.fields(idm.bytes);
  const slm = it.find(t => t.number === 2 && t.wire === 2);
  const slf = slm ? Wire.fields(slm.bytes) : [];
  const d6 = Number(Wire.number(slf, 6, 0n)), d7 = Number(Wire.number(slf, 7, 0n));
  const item = Number(Wire.number(idf, 1)), inst = Wire.number(idf, 2);
  if (d6 > 0) cands.push({ item, inst, d6, d7 });
}
console.log('items with real dur:', cands.length);
for (const x of cands.slice(0, 8)) console.log(' ', x.item, String(x.inst).slice(-6), `${x.d6}/${x.d7}`);
// ลองขาย 1 ชิ้นด้วย dur ถูก vs ผิด
const t = cands.find(x => x.item >= 300000000) || cands[0];
if (t) {
  for (const dur of [0, t.d6]) {
    try {
      const r = await c.requestWithReconnect(CMD.MARKET_SELL,
        marketSellPayload([{ instanceId: t.inst, count: 1 }], t.item, 5000, dur, 4000));
      console.log(`sell ${t.item} dur=${dur} →`, JSON.stringify(checkSellRes(r)).slice(0, 80));
      break; // ขายได้แล้วหยุด
    } catch (e) { console.log(`sell ${t.item} dur=${dur} →`, e.message); }
  }
}
process.exit(0);
