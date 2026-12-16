import { ArenaClient, marketSellPayload, checkSellRes, CMD, listingFee } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
const inv = c.connection.inventory || [];
const targets = inv.filter(x => x.instanceId > 0n && (x.item === 301060018 || x.item === 301060003));
console.log('targets:', targets.map(x => `${x.item}#${String(x.instanceId).slice(-6)} dur=${x.dur}`));
for (const t of targets) {
  const price = t.item === 301060018 ? 45119 : 33032;
  const fee = listingFee ? undefined : undefined;
  try {
    const r = await c.requestWithReconnect(CMD.MARKET_SELL,
      marketSellPayload([{ instanceId: t.instanceId, count: t.count }], t.item, price, 0, 16000));
    const d = checkSellRes(r);
    console.log(t.item, 'dur=0 →', JSON.stringify(d).slice(0, 120));
  } catch (e) { console.log(t.item, 'dur=0 → ERR', e.message); }
}
process.exit(0);
