import * as Wire from './wire.mjs';
import fs from 'node:fs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const items = new Map(JSON.parse(fs.readFileSync('items.json','utf8')).map(i=>[i.id, i.nameTh||i.name]));
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
for (const cid of decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 10000))) {
  for (const tab of [0,1]) {
    let entries=[];
    try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 8000)); } catch(e){ console.log(`cid${cid} tab${tab}: ${e.message.slice(0,40)}`); continue; }
    const names = entries.slice(0,8).map(e=>items.get(e.item)||e.item).join(', ');
    console.log(`cid=${cid} tab=${tab}: ${entries.length} offers — ${names}${entries.length>8?'…':''}`);
  }
}
conn.close(); process.exit(0);
