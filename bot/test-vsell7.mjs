// f1 = RAW index ของ item ใน inv list (order ตามที่ server ส่ง), f2 = count — ชุด tail
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
// tail 13 ตัวตาม raw order
const cells=[];
for(let k=inv.length-13;k<inv.length;k++) cells.push({pos:k,f2:inv[k].count,item:inv[k].item});
console.log('FIRE rawIdx:',cells.map(x=>`${x.pos}:${x.item}x${x.f2}`).join(' '));
const req = Wire.concat(
  Wire.blob(1, Wire.concat(...cells.map(x =>
    Wire.blob(1, Wire.concat(Wire.integer(1, x.pos), Wire.integer(2, x.f2)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try { const r = await conn.request(0x8f40bb1, req, 8000); console.log('res', r.length+'B', r.toString('hex').slice(0,80)); }
catch(e) { console.log('err', e.message); }
await new Promise(r=>setTimeout(r,2000));
// ลองอีกแบบ: f1 = 211..223 คงที่ (เหมือน pcap) + f2 = count
const cells2=[];
for(let i=0;i<13;i++){const it=inv[inv.length-13+i];cells2.push({pos:211+i,f2:it.count,item:it.item});}
const req2 = Wire.concat(
  Wire.blob(1, Wire.concat(...cells2.map(x =>
    Wire.blob(1, Wire.concat(Wire.integer(1, x.pos), Wire.integer(2, x.f2)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try { const r = await conn.request(0x8f40bb1, req2, 8000); console.log('res2', r.length+'B', r.toString('hex').slice(0,80)); }
catch(e) { console.log('err2', e.message); }
await new Promise(r=>setTimeout(r,2000));
conn.close(); process.exit(0);
