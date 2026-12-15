import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const inv = c.connection.inventory || [];
for (const id of ['35335479','35335808','35335707']) {
  const x = inv.find(y=>String(y.instanceId).endsWith(id));
  console.log(`inst ${id}: ${x?'ยังอยู่ item='+x.item+' @'+x.slot:'หายแล้ว ✅'}`);
}
const koen = inv.filter(x=>x.item===202100002).reduce((s,x)=>s+x.count,0);
console.log('koen stacks total:', koen);
c.connection.close(); process.exit(0);
