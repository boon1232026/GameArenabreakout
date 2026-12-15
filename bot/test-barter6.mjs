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
console.log('shopId:', shopId);

// detail: ลอง f2 variants + f3 descriptor หลายแบบ
const D = (f2, f3) => Wire.concat(Wire.integer(2,f2), Wire.blob(3,f3), Wire.integer(1,shopId));
const dvars = [
  ['f2=2',            D(2, Wire.concat(Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,0), Wire.integer(4,403010001)))],
  ['f2=0',            D(0, Wire.concat(Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,0), Wire.integer(4,403010001)))],
  ['f2=1 f3={f4:it}', D(1, Wire.concat(Wire.integer(4, target.costs[0].item)))],
  ['f2=1 f3={f1:it}', D(1, Wire.concat(Wire.integer(1, target.costs[0].item)))],
  ['f2=3',            D(3, Wire.concat(Wire.integer(2,1), Wire.integer(4,target.costs[0].item)))],
];
for (const [name, req] of dvars) {
  try {
    const r = await conn.request(CMD.CONTACT_DETAIL, req, 7000);
    console.log(`detail ${name} → ${r.length}B`); if (r.length>15) dump(r);
  } catch(e){ console.log(`detail ${name} → ${e.message.slice(0,50)}`); }
}
// ลอง 0x8f40bb1 ด้วย cost items (f1=inventory slot index? ลอง item ids ดิบ)
const raw = (hex) => Buffer.from(hex, 'hex');
const giveItems = Wire.concat(
  Wire.blob(1, Wire.concat(...target.costs.map(x => Wire.blob(1, Wire.concat(Wire.integer(1, x.item), Wire.integer(2, x.qty)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try {
  const r = await conn.request(0x8f40bb1, giveItems, 7000);
  console.log(`0x8f40bb1 items → ${r.length}B`); dump(r);
} catch(e){ console.log(`0x8f40bb1 → ${e.message.slice(0,50)}`); }
conn.close(); process.exit(0);
