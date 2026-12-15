// f1 = index ของ item ใน list เรียง instId (จาก 211 ลงไป), f2 = count จริง
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
// ดึง raw stream order — decodeInventory อาจไม่เก็บ order; ใช้ inv ตามที่มี + sort instId
const inv = [...(conn.inventory||[])].sort((a,b)=>Number(a.instanceId-b.instanceId));
console.log('items',inv.length,'| idx 200-253:');
for(let k=200;k<inv.length;k++) console.log(`  [${k}] ${inv[k].item}×${inv[k].count} inst=..${String(inv[k].instanceId).slice(-5)}`);
// ยิงชุดล่างสุด 13 ตัว (เหมือน pcap) — f1=sortedIdx, f2=count
const cells=[];
for(let k=inv.length-13;k<inv.length;k++) cells.push({pos:k,qty:inv[k].count,item:inv[k].item});
console.log('FIRE:',cells.map(x=>`${x.pos}:${x.qty}`).join(' '));
const req = Wire.concat(
  Wire.blob(1, Wire.concat(...cells.map(x =>
    Wire.blob(1, Wire.concat(Wire.integer(1, x.pos), Wire.integer(2, x.qty)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try {
  const r = await conn.request(0x8f40bb1, req, 8000);
  console.log('res', r.length+'B', r.toString('hex').slice(0,100));
} catch(e) { console.log('err', e.message); }
await new Promise(r=>setTimeout(r,3000));
console.log('pushes:',(conn.pushes||[]).length);
conn.close(); process.exit(0);
