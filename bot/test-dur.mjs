import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
for (const x of (c.connection.inventory || [])) {
  if (x.instanceId > 0n && /^(301|405)/.test(String(x.item)))
    console.log(x.item, String(x.instanceId).slice(-8), 'dur=' + x.dur, 'maxDur=' + x.maxDur);
}
process.exit(0);
