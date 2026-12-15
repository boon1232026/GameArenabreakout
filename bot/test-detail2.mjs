import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,60));} return out; };
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
let shown=0;
for (const cid of cts) for (const tab of [0,1]) {
  let entries=[];
  try { entries = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab), 10000)); } catch{ continue; }
  for (const e of entries) {
    const k = e.costs.find(x=>x.item===MARKET_KIND);
    if (!k || e.costs.length!==1 || shown>=4) continue;
    shown++;
    console.log(`\nshopId=${e.shopId} price=${k.qty} cid=${cid} tab=${tab}`);
    // ลอง 3 รูปแบบ payload
    for (const [tag,pl] of [
      ['A:{f2:1,f3{koen},f1}', Wire.concat(Wire.integer(2,1),
        Wire.blob(3,Wire.concat(Wire.integer(1,0),Wire.integer(2,k.qty),Wire.integer(3,0),Wire.integer(4,MARKET_KIND))),
        Wire.integer(1,e.shopId))],
      ['B:{f1,f2:1}', Wire.concat(Wire.integer(1,e.shopId),Wire.integer(2,1))],
      ['C:{f1,f2:0,f3{koen}}', Wire.concat(Wire.integer(1,e.shopId),Wire.integer(2,0),
        Wire.blob(3,Wire.concat(Wire.integer(1,0),Wire.integer(2,k.qty),Wire.integer(3,0),Wire.integer(4,MARKET_KIND))))],
    ]) {
      try { const r = await conn.request(CMD.CONTACT_DETAIL, pl, 8000);
        console.log(` ${tag} → ${r.length}B`); console.log(dump(r).map(l=>'   '+l).join('\n').slice(0,400)); }
      catch(err){ console.log(` ${tag} → ${err.message.slice(0,45)}`); }
    }
  }
}
conn.close(); process.exit(0);
