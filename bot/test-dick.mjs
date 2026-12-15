import * as Wire from './wire.mjs';
import { ArenaClient, decodeContactShop, contactShopPayload, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const cts = await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 10000);
console.log('contacts:', Wire.fields(cts).filter(f=>f.number===2).map(f=>Number(Wire.number(Wire.fields(f.bytes),1))).join(','));
for (const tab of [0,1]) {
  const res = await conn.request(CMD.CONTACT_SHOP, contactShopPayload(6, tab), 10000);
  const top = {}; for (const f of Wire.fields(res)) top[`f${f.number}`]=(top[`f${f.number}`]||0)+1;
  console.log(`dick tab${tab}: top fields`, JSON.stringify(top), res.length+'B');
  const offers = decodeContactShop(res);
  console.log('  decodeContactShop:', offers.length, 'offers');
  // ลองอ่าน f10.f5
  const f10 = Wire.fields(res).find(f=>f.number===10&&f.wire===2);
  if (f10) {
    const inner = Wire.fields(f10.bytes);
    const f5s = inner.filter(f=>f.number===5&&f.wire===2);
    console.log(`  f10.f5[] = ${f5s.length} offers`);
    for (const o of f5s.slice(0,6)) {
      const e = Wire.fields(o.bytes);
      const rw = e.find(g=>g.number===2&&g.wire===2);
      const rf = rw?Wire.fields(rw.bytes):[];
      const costs = e.filter(g=>g.number===3&&g.wire===2).map(g=>{const c=Wire.fields(g.bytes);return `${Wire.number(c,1)}×${Wire.number(c,2)}`;});
      console.log(`   shopId=${Wire.number(e,1)} → get ${Wire.number(rf,1)}×${Wire.number(rf,2)} | pay ${costs.join(" + ")} | f6=${Wire.number(e,6)} f7=${Wire.number(e,7)}`);
    }
  }
}
conn.close(); process.exit(0);
