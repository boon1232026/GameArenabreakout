import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders, decodeOrderBook, marketBookPayload, marketSellPayload, checkSellRes } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const pending = new Set(decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 12000)).map(o => o.item));
console.log('pending items:', [...pending].join(','));
// container de cada item pending vs um controle
for (const st of conn.inventory || []) {
  if (pending.has(st.item) || st.item === 403010001) {
    console.log(`item=${st.item} inst=${st.instanceId} cont=${st.container} slot=${st.slot} cnt=${st.count}${pending.has(st.item) ? ' ←PENDING' : ''}`);
  }
}
conn.close(); process.exit(0);
