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
const shopId = 700027;
// หา ingredient instanceIds ในคลัง (ที่ซื้อมาเมื่อกี้)
const want = [408050005, 408050012, 408050007, 408050003];
const mine = (conn.inventory||[]).filter(x => want.includes(x.item));
console.log('ingredients in inv:', mine.map(m=>`${m.item}:${m.instanceId}`).join(', '));

const tries = [
  ['bb1 {f1:shopId,f2:1}', 0x8f40bb1, Wire.concat(Wire.blob(1, Wire.blob(1, Wire.concat(Wire.integer(1,shopId), Wire.integer(2,1)))), Wire.blob(2, Wire.integer(2,0)))],
  ['bb1 {f1:itemId,f2:qty}×4', 0x8f40bb1, Wire.concat(Wire.blob(1, Wire.concat(...want.map(i=>Wire.blob(1,Wire.concat(Wire.integer(1,i),Wire.integer(2,1)))))), Wire.blob(2, Wire.integer(2,0)))],
  ['bb1 {f1:instId,f2:1}×4', 0x8f40bb1, Wire.concat(Wire.blob(1, Wire.concat(...mine.map(m=>Wire.blob(1,Wire.concat(Wire.integer(1,m.instanceId),Wire.integer(2,1)))))), Wire.blob(2, Wire.integer(2,0)))],
  ['d4 f1=shopId,big',      0x80000d4, Wire.concat(Wire.integer(2,2), Wire.blob(1, Wire.concat(Wire.integer(4,403010001), Wire.integer(5,0), Wire.integer(1,BigInt(shopId)), Wire.integer(2,1), Wire.integer(3,0))), Wire.integer(5,0))],
];
for (const [name, cmd, req] of tries) {
  try {
    const r = await conn.request(cmd, req, 7000);
    console.log(`${name} → ${r.length}B`); if (r.length) dump(r);
  } catch(e){ console.log(`${name} → ${e.message.slice(0,50)}`); }
}
// ดู pushes หลังทดลอง
await new Promise(r=>setTimeout(r,1500));
for (const p of conn.pushes.slice(-6)) console.log(`push 0x${p.message.toString(16)} ${p.payload.length}B`);
conn.close(); process.exit(0);
