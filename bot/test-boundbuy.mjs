import { ArenaClient, marketSellPayload, checkSellRes, CMD, quickBuyPayload, decodeBuyStackRes,
         vendorSellPayload, decodeVendorSell } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
// ซื้อถั่ว 408020001 1 ชิ้น @≤826 วางตำแหน่งทดลองหลายช่องจนกว่าจะติด
let instId = 0n;
for (const [col,row] of [[8,17],[8,13],[8,11],[1,19],[1,20],[7,21],[8,21],[7,22],[8,22],[8,23],[8,34],[8,41],[8,39]]) {
  try {
    const r = await c.requestWithReconnect(CMD.MARKET_QUICK_BUY,
      quickBuyPayload([{ item: 408020001, qty: 1, maxPrice: 826, dur: 0 }],
                      [{ item: 408020001, col, row, rot: 0 }]));
    const got = decodeBuyStackRes(r);
    instId = got?.items?.[0]?.instanceId || 0n;
    console.log('buy @', col, row, '→ instId', String(instId).slice(-8) || 'none');
    if (instId) break;
  } catch (e) { console.log('buy @', col, row, '→', e.message.slice(0, 60)); }
}
if (!instId) { console.log('ซื้อไม่ได้ — คลังเต็มจริง'); process.exit(0); }
// ลองขายตลาดทันที
try {
  const r = await c.requestWithReconnect(CMD.MARKET_SELL,
    marketSellPayload([{ instanceId: instId, count: 1 }], 408020001, 800, 0, 750));
  console.log('market sell →', JSON.stringify(checkSellRes(r)).slice(0, 100));
} catch (e) { console.log('market sell →', e.message); }
// ลองขาย NPC
try {
  const r = await c.requestWithReconnect(CMD.CONTACT_BUY,
    vendorSellPayload([{ instId, qty: 1, expectedKoen: 5 }], 2));
  console.log('npc sell →', JSON.stringify(decodeVendorSell(r)).slice(0, 100));
} catch (e) { console.log('npc sell →', e.message); }
process.exit(0);
