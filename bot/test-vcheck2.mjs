import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
const target = inv.find(x=>String(x.instanceId)==="744046574073545714");
console.log('item 201050039 inst ...5714 still there?', !!target);
const koen = inv.filter(x=>x.item===403010001).map(x=>`${x.count}`);
console.log('koen stacks:', koen.join(",") || 'none');
conn.close(); process.exit(0);
