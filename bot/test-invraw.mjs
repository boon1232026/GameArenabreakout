import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
const g = await c.gameLogin(acc, process.env.ACC);
// decodeInventory uses g payload f4.f2[] — find raw buffer path
const buf = g?.payload || g?.body || g?.raw;
console.log('g keys:', Object.keys(g || {}), 'buf?', buf ? buf.length : 'no');
process.exit(0);
