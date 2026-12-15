import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, decodeContactShop, contactShopPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf, d=0) => {
  try { for (const f of Wire.fields(buf)) {
    if (f.wire === 2) { console.log(' '.repeat(d)+`f${f.number} {`); dump(f.bytes, d+2); console.log(' '.repeat(d)+'}'); }
    else console.log(' '.repeat(d)+`f${f.number} = ${f.value}`);
  } } catch(e){ console.log(' '.repeat(d)+'(raw '+buf.toString('hex').slice(0,120)+')'); }
};
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0)));
let target = null;
for (const cid of cts) for (const tab of [0,1]) {
  let es=[]; try{es=decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,tab)));}catch{continue}
  for (const e of es) if (e.item === 408050006) target = { cid, ...e };
}
const shopId = target.shopId;
const variants = [
  ['rep f3{f1:it,f2:q,f3:q}', Wire.concat(Wire.integer(2,1), ...target.costs.map(x=>Wire.blob(3,Wire.concat(Wire.integer(1,x.item),Wire.integer(2,x.qty),Wire.integer(3,x.qty)))), Wire.integer(1,shopId))],
  ['f3{f1:it,f2:q,f3:q} เดียว', Wire.concat(Wire.integer(2,1), Wire.blob(3,Wire.concat(Wire.integer(1,target.costs[0].item),Wire.integer(2,1),Wire.integer(3,1))), Wire.integer(1,shopId))],
  ['f2=1,f3 ทุก cost flat', Wire.concat(Wire.integer(2,1), Wire.blob(3, Wire.concat(...target.costs.flatMap(x=>[Wire.blob(1,Wire.concat(Wire.integer(1,x.item),Wire.integer(2,x.qty)))]))), Wire.integer(1,shopId))],
];
for (const [name, req] of variants) {
  try {
    const r = await conn.request(CMD.CONTACT_DETAIL, req, 7000);
    console.log(`${name} → ${r.length}B`); if(r.length>15) dump(r); else console.log('  ', r.toString('hex'));
  } catch(e){ console.log(`${name} → ${e.message.slice(0,50)}`); }
}
conn.close(); process.exit(0);
