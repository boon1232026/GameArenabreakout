// f1 = grid cell (row*10+col) ของไอเท็มจริง, f2 = count
import * as Wire from './wire.mjs';
import { ArenaClient } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = conn.inventory||[];
const gridded = inv.filter(x=>x.row!==undefined);
console.log('gridded items:',gridded.length);
// โชว์ cell ทั้งหมดที่มีของ
const cells = gridded.map(x=>({cell:x.row*10+x.col,item:x.item,count:x.count,col:x.col,row:x.row}));
console.log('cells:',cells.slice(0,40).map(x=>`${x.cell}:${x.item}x${x.count}`).join(' '));
// ยิง bb1 ด้วย cell จริงทุกตัว — f2=count
const req = Wire.concat(
  Wire.blob(1, Wire.concat(...cells.map(x =>
    Wire.blob(1, Wire.concat(Wire.integer(1, x.cell), Wire.integer(2, x.count)))))),
  Wire.blob(2, Wire.integer(2, 0)));
try { const r = await conn.request(0x8f40bb1, req, 10000); console.log('res', r.length+'B', r.toString('hex').slice(0,120)); }
catch(e) { console.log('err', e.message); }
await new Promise(r=>setTimeout(r,3000));
console.log('pushes:',(conn.pushes||[]).length);
conn.close(); process.exit(0);
