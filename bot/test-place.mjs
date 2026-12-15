import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodePushItems, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;

// เคลมเมล box1 (ของที่ซื้อจากสายข่าว)
for (const box of [1,3]) {
  const mails = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)),8000)).catch?[]:[];
}
try{await conn.request(CMD.MAIL_CLAIM, Wire.concat(Wire.integer(1,1),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0)),8000);}catch(e){}
await new Promise(r=>setTimeout(r,1200));

// หาของใหม่จาก push (op=1/3)
const fresh = [];
for (const p of conn.pushes||[]) {
  if (p.message!==0x8100001) continue;
  for (const x of decodePushItems(p.payload)) if (x.op===1||x.op===3) fresh.push(x);
}
console.log("fresh items:", fresh.map(x=>`${x.item}#${x.instanceId}×${x.count}`).join(", ") || "none");

// หาช่องว่างในกริด (row 40+ น่าจะว่าง)
const used = new Set((conn.inventory||[]).filter(x=>x.row!==undefined).map(x=>x.row*10+x.col));
let cell=400; while(used.has(cell))cell++;
const col=cell%10, row=(cell-col)/10;
console.log(`free cell (${col},${row})`);

for (const x of fresh.slice(0,3)) {
  // 0x8000014: f2=instId, f3={0,0,1,{col,row},itemId,qty}
  const req = Wire.concat(
    Wire.integer(2, x.instanceId),
    Wire.blob(3, Wire.concat(
      Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,1),
      Wire.blob(4, Wire.concat(Wire.integer(1,col), Wire.integer(2,row))),
      Wire.integer(5, x.item), Wire.integer(6, x.count))));
  try {
    const r = await conn.request(0x8000014, req, 8000);
    const e = Wire.fields(r); const err=e.find(t=>t.number===1&&t.wire===2);
    const code = err ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(err.bytes),1))) : 'SUCCESS';
    console.log(`place ${x.item}#${x.instanceId} → ${code}`);
    cell++; const c2=cell%10; const r2=(cell-c2)/10;
  } catch(e2){console.log(`place ${x.item}: ${e2.message.slice(0,50)}`);}
  await new Promise(r=>setTimeout(r,400));
}
conn.close(); process.exit(0);
