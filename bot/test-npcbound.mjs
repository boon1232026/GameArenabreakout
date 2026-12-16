import { ArenaClient, CMD, vendorSellPayload, decodeVendorSell, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
const inv = c.connection.inventory || [];
const armor = inv.find(x => x.item === 301060018 && x.instanceId > 0n);
console.log('armor:', armor ? String(armor.instanceId).slice(-8) : 'ไม่เจอ');
if (armor) {
  for (const ch of [2, 1, 3, 4, 5, 6]) {
    try {
      const r = decodeVendorSell(await c.requestWithReconnect(CMD.CONTACT_BUY,
        vendorSellPayload([{ instId: armor.instanceId, qty: 1, expectedKoen: 100 }], ch)));
      console.log('NPC ช่อง', ch, '→', JSON.stringify(r).slice(0, 80));
      if (r.paid > 0) break;
    } catch (e) { console.log('NPC ช่อง', ch, '→', e.message.slice(0, 60)); }
  }
}
process.exit(0);
