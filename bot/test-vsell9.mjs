// เปิดแผงขายก่อน: 0x8f40be2 {f1:{0,0}} + 0x8f40be0 {f1:hash} แล้วค่อย bb1
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
// 1) vendor price table (เหมือน pcap)
await conn.request(0x8f40701, Wire.integer(1,1), 15000).catch(e=>console.log('701',e.message));
// 2) be2 {f1:{0,0}}
let r = await conn.request(0x8f40be2, Wire.blob(1, Wire.concat(Wire.integer(1,0),Wire.integer(2,0))), 8000).catch(e=>({err:e.message}));
console.log('be2:', r.err||r.length+'B');
// 3) be0 {f1:3444862671} — hash จาก pcap (ลองค่าเดิม + ค่าของ acc)
for (const h of [3444862671, 692947371]) {
  r = await conn.request(0x8f40be0, Wire.integer(1,h), 8000).catch(e=>({err:e.message}));
  console.log(`be0(${h}):`, r.err||r.toString('hex'));
}
// 4) bb1 ด้วย cell จริง f5
const gridded = inv.filter(x=>x.row!==undefined&&/^(20|40)/.test(String(x.item)));
const cells = gridded.slice(0,15).map(x=>({cell:x.row*10+x.col,item:x.item,count:x.count}));
console.log('sell cells:',cells.map(x=>`${x.cell}:${x.item}x${x.count}`).join(' '));
const req = Wire.concat(
  Wire.blob(1, Wire.concat(...cells.map(x =>
    Wire.blob(1, Wire.concat(Wire.integer(1, x.cell), Wire.integer(2, x.count)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try { const r2 = await conn.request(0x8f40bb1, req, 10000); console.log('bb1 res', r2.length+'B', r2.toString('hex').slice(0,120)); }
catch(e) { console.log('bb1 err', e.message); }
await new Promise(r=>setTimeout(r,3000));
conn.close(); process.exit(0);
