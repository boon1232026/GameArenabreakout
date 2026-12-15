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
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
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
console.log('offer shopId:', target.shopId);
const variants = [
  ['f1=shopId,f4=0',        Wire.concat(Wire.integer(2,2), Wire.blob(1, Wire.concat(Wire.integer(4,0), Wire.integer(5,0), Wire.integer(1,target.shopId), Wire.integer(2,1), Wire.integer(3,0))), Wire.integer(5,0))],
  ['f1=shopId,f4=kind',     Wire.concat(Wire.integer(2,2), Wire.blob(1, Wire.concat(Wire.integer(4,403010001), Wire.integer(5,0), Wire.integer(1,target.shopId), Wire.integer(2,1), Wire.integer(3,0))), Wire.integer(5,0))],
  ['f1=shopId,f3=cost1',    Wire.concat(Wire.integer(2,2), Wire.blob(1, Wire.concat(Wire.integer(4,403010001), Wire.integer(5,0), Wire.integer(1,target.shopId), Wire.integer(2,1), Wire.integer(3,target.costs[0].item))), Wire.integer(5,0))],
  ['f2=1(bar),f1=shopId',   Wire.concat(Wire.integer(2,1), Wire.blob(1, Wire.concat(Wire.integer(4,0), Wire.integer(5,0), Wire.integer(1,target.shopId), Wire.integer(2,1), Wire.integer(3,0))), Wire.integer(5,0))],
];
for (const [name, req] of variants) {
  try {
    const r = await conn.request(CMD.CONTACT_BUY, req, 8000);
    console.log(`\n=== ${name} → ${r.length}B`); dump(r);
    if (r.length > 15) break;
  } catch(e){ console.log(`\n=== ${name} → ${e.message.slice(0,60)}`); }
}
conn.close(); process.exit(0);
