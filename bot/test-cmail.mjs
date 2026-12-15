import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, decodeContactDetail, decodeMailList, decodePushItems, contactShopPayload, contactDetailPayload, contactBuyPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,80));} return out; };

// claim box1 ก่อน (ของที่ซื้อรอบก่อนค้างอยู่)
for (const box of [1,3]) {
  const ml = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 12000));
  console.log(`box${box}: ${ml.length} mails`, JSON.stringify(ml,(k,v)=>typeof v==='bigint'?String(v):v).slice(0,200));
  if (ml.length) {
    const mark = conn.pushes.length;
    const res = await conn.request(CMD.MAIL_CLAIM, Wire.concat(Wire.integer(1,box),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0)), 12000);
    console.log(`claim res ${res.length}B:`); console.log(dump(res).map(l=>' '+l).join('\n').slice(0,600));
    await new Promise(r=>setTimeout(r,1500));
    for (const p of conn.pushes.slice(mark)) {
      let items='';
      try { items = decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}x${x.count}`).join('|'); } catch{}
      console.log(`  push 0x${p.message.toString(16)} ${p.payload.length}B ${items}`);
    }
  }
}
conn.close(); process.exit(0);
