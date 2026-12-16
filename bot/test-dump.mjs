import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin(process.env.ACC, "11223344", null);
if (acc.ret === 1005) acc = await c.accountLogin(process.env.ACC, "11223344", await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, process.env.ACC));
console.log('inv items:', (c.connection.inventory||[]).length);
process.exit(0);
