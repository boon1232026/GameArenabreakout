import * as Wire from './wire.mjs';
import { ArenaClient, CMD, contactShopPayload, contactDetailPayload, MARKET_KIND } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW');} return out; };
const raw = await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000);
console.log('CONTACT_LIST raw:'); console.log(dump(raw).map(l=>' '+l).join('\n'));
// เทส detail กับแต่ละ contact ว่าตัวไหนใช้ได้
for (const f of Wire.fields(raw)) {
  if (f.number!==2 || f.wire!==2) continue;
  const e=[...Wire.fields(f.bytes)];
  const cid = Number(Wire.number(e,1)), lvl = Number(Wire.number(e,9));
  // ดึง shop ของตัวนี้ แล้วลอง detail 1 ตัว
  let shopN=0, detOk=0, detErr='';
  try {
    const sr = await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,0), 10000);
    for (const g of Wire.fields(sr)) if (g.number===2 && g.wire===2) shopN++;
    // หา koen offer แรก
    for (const g of Wire.fields(sr)) {
      if (g.number!==2 || g.wire!==2) continue;
      const ge=[...Wire.fields(g.bytes)];
      const shopId=Wire.number(ge,1);
      const f3=ge.find(t=>t.number===3&&t.wire===2);
      if (!f3) continue;
      const c3=[...Wire.fields(f3.bytes)];
      if (Number(Wire.number(c3,1))!==MARKET_KIND) continue;
      const price=Wire.number(c3,2);
      try {
        const r = await conn.request(CMD.CONTACT_DETAIL, Wire.concat(Wire.integer(2,1),
          Wire.blob(3,Wire.concat(Wire.integer(1,0),Wire.integer(2,price),Wire.integer(3,0),Wire.integer(4,MARKET_KIND))),
          Wire.integer(1,shopId)), 8000);
        if (r.length>20) detOk=1; else detErr=r.toString('hex').slice(0,30);
      } catch(err){ detErr=err.message.slice(0,30); }
      break;
    }
  } catch(e){ detErr='shop:'+e.message.slice(0,30); }
  console.log(`cid=${cid} level=${lvl} shopEntries=${shopN} detail=${detOk?'OK':detErr}`);
}
conn.close(); process.exit(0);
