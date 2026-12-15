// f1 = sorted-instId index, f2 = vendor price (v3/v4/v5 ลองทีละแบบ)
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
// ดึงตารางราคา vendor สด
const tblRes = await conn.request(0x8f40701, Wire.integer(1,1), 15000).catch(()=>null);
const tbl = new Map();
if (tblRes) for(const r of Wire.fields(tblRes).filter(t=>t.number===2&&t.wire===2)){
  const re=Wire.fields(r.bytes);
  tbl.set(Number(Wire.number(re,1)),[Number(Wire.number(re,3)),Number(Wire.number(re,4)),Number(Wire.number(re,5))]);
}
console.log('vendor table:',tbl.size);
const inv = [...(conn.inventory||[])].sort((a,b)=>Number(a.instanceId-b.instanceId));
// ลองหลาย interpretation: f2 = v3 / v4 / v5 / v3*count
for (const mode of ['v3','v4','v5','v3xc','count','v4xc']) {
  const cells=[];
  for(let k=240;k<inv.length;k++){
    const it=inv[k]; const p=tbl.get(it.item)||[0,0,0];
    const f2 = mode==='v3'?p[0]:mode==='v4'?p[1]:mode==='v5'?p[2]:mode==='v3xc'?p[0]*it.count:mode==='v4xc'?p[1]*it.count:it.count;
    cells.push({pos:k,f2,item:it.item});
  }
  const req = Wire.concat(
    Wire.blob(1, Wire.concat(...cells.map(x =>
      Wire.blob(1, Wire.concat(Wire.integer(1, x.pos), Wire.integer(2, x.f2)))))),
    Wire.blob(2, Wire.integer(2, 0)));
  try {
    const r = await conn.request(0x8f40bb1, req, 8000);
    console.log(`mode=${mode}: res ${r.length}B ${r.toString('hex').slice(0,60)}`);
  } catch(e) { console.log(`mode=${mode}: err ${e.message}`); }
  await new Promise(r=>setTimeout(r,400));
}
await new Promise(r=>setTimeout(r,2000));
conn.close(); process.exit(0);
