import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
const junk = inv.find(x=>x.row!==undefined && /^20/.test(String(x.item)) && x.count===1);
console.log(`item ${junk.item} inst=${junk.instanceId} at (${junk.col},${junk.row})`);
// be2 + be0 เพื่อเปิดแผง
await conn.request(0x8f40be2, Wire.blob(1, Wire.concat(Wire.integer(1,0),Wire.integer(2,0))), 8000).catch(()=>{});
const r0 = await conn.request(0x8f40be0, Wire.integer(1,3444862671), 8000).catch(()=>null);
console.log('be0:', r0?.toString('hex'));
// ลอง move ไป panel — f3.f1/f2 = 131/10001 variants, f4 = coords เป้าหมาย
const tries = [
  {a:0,b:0,d:1,col:1,row:211,tag:'row=211direct'},
  {a:0,b:0,d:1,col:1,row:2110,tag:'row*10?'},
  {a:131,b:0,d:1,col:1,row:1,tag:'f1=131'},
  {a:10001,b:0,d:1,col:1,row:1,tag:'f1=10001'},
  {a:0,b:131,d:1,col:1,row:1,tag:'f2=131'},
  {a:0,b:10001,d:1,col:1,row:1,tag:'f2=10001'},
  {a:0,b:0,d:1,col:1,row:211,tag:'cellAsRow211'},
  {a:0,b:0,d:1,col:11,row:21,tag:'col11row21'},
];
for (const t of tries) {
  const req = Wire.concat(
    Wire.integer(1, 0), Wire.integer(2, junk.instanceId),
    Wire.blob(3, Wire.concat(
      Wire.integer(1,t.a), Wire.integer(2,t.b), Wire.integer(3,t.d),
      Wire.blob(4, Wire.concat(Wire.integer(1,t.col), Wire.integer(2,t.row))),
      Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
  try {
    const r = await conn.request(0x8000014, req, 8000);
    const e = Wire.fields(r); const err=e.find(t2=>t2.number===1&&t2.wire===2);
    const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 'OK?';
    console.log(`${t.tag}: res ${r.length}B code=${code}`);
  } catch(e2) { console.log(`${t.tag} err ${e2.message}`); }
  await new Promise(r=>setTimeout(r,400));
}
conn.close(); process.exit(0);
