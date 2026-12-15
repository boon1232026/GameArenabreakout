// ทดสอบ price band: ลองขายของที่เคย -81204 หลายราคา — ตัดสินว่า bound หรือ band
// usage: node bot/test-band.mjs <email> <password>
import * as Wire from './wire.mjs';
import { ArenaClient, CMD, marketSellPayload, marketBookPayload, checkSellRes, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
c.onLog = (m) => console.log(m);

let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha] เปิด browser…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
const game = await c.gameLogin(acc, email);
if (game.ret !== 0) { console.log('game login fail', game.ret); process.exit(1); }
await c.openLobby(game);

const npcT = await c.npcPriceTable().catch(() => new Map());
const inv = (c.connection?.inventory || []).filter((i) => i.col !== undefined);
const pendOrders = new Set(decodeMyOrders(await c.requestWithReconnect(0x8f20022, Buffer.alloc(0))).map((o) => o.item));
console.log('pending buy orders:', [...pendOrders].join(', '));

const TARGETS = [201050069, 201050072, 201050071, 202100002];
async function sweep(x) {
  const ref = npcT.get(x.item)?.ref || 0;
  const locked = pendOrders.has(x.item) ? ' [คำสั่งซื้อค้าง]' : '';
  for (const mult of [1.0, 0.95, 0.92, 0.9]) {
    const px = Math.max(1, Math.round(ref * mult));
    try {
      try { await c.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(x.item, x.dur || 0)); } catch {}
      const res = await c.requestWithReconnect(CMD.MARKET_SELL, marketSellPayload([x], x.item, px, x.dur || 0, ref));
      checkSellRes(res);
      console.log(`✅✅ ${x.item}${locked} ขายสำเร็จ @${px} (${mult}×ref${ref}) inst=${x.instanceId}`);
      return;
    } catch (e) { console.log(`❌ ${x.item}${locked} @${px} (${mult}×ref${ref}) → ${e.message}`); }
  }
}
for (const id of TARGETS) {
  const x = inv.find((i) => i.item === id);
  if (!x) { console.log(`— ${id} ไม่อยู่กริด`); continue; }
  await sweep(x);
}
process.exit(0);
