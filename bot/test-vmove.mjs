// ทดสอบ 0x8000014 = move item → ย้าย junk ไปแผงขาย (row 21+) แล้ว bb1
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
const junk = inv.filter(x=>x.row!==undefined && /^20/.test(String(x.item)) && x.count===1)[0];
if (!junk) { console.log('no junk'); process.exit(0); }
console.log(`move ${junk.item} inst=${junk.instanceId} from (${junk.col},${junk.row}) → (1,21)=cell211`);
const req = Wire.concat(
  Wire.integer(1, 0),
  Wire.integer(2, junk.instanceId),
  Wire.blob(3, Wire.concat(
    Wire.integer(1,0), Wire.integer(2,0), Wire.integer(3,1),
    Wire.blob(4, Wire.concat(Wire.integer(1,1), Wire.integer(2,21))),
    Wire.integer(5, junk.item), Wire.integer(6, junk.count))));
try { const r = await conn.request(0x8000014, req, 8000); console.log('move res', r.length+'B', r.toString('hex')); }
catch(e) { console.log('move err', e.message); }
await new Promise(r=>setTimeout(r,1000));
// ตอนนี้ของน่าจะอยู่แผงขาย cell 211 → ยิง bb1
const req2 = Wire.concat(
  Wire.blob(1, Wire.blob(1, Wire.concat(Wire.integer(1,211), Wire.integer(2,1)))),
  Wire.blob(2, Wire.integer(2,0)));
try { const r2 = await conn.request(0x8f40bb1, req2, 8000); console.log('bb1 res', r2.length+'B', r2.toString('hex')); }
catch(e) { console.log('bb1 err', e.message); }
await new Promise(r=>setTimeout(r,2000));
conn.close(); process.exit(0);
