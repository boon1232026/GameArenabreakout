import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login ret', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const inv = conn.inventory || [];
// ทดสอบรูปแบบ d3 barter — ส่งวัตถุดิบผิดชนิด (instId ของของชิ้นอื่นที่เรามีจริง)
const junk = inv.find(x=>x.item===201050039) || inv[200];
console.log('test mat:', junk.item, 'inst', String(junk.instanceId));
const req = Wire.concat(
  Wire.integer(2, 1),
  Wire.blob(3, Wire.concat(
    Wire.integer(1, junk.instanceId), Wire.integer(2, 1), Wire.integer(3, 0), Wire.integer(4, junk.item))),
  Wire.integer(1, 400056));
try {
  const r = await conn.request(CMD.CONTACT_DETAIL, req, 10000);
  console.log('RES', r.length+'B', r.toString('hex').slice(0,120));
  const e = Wire.fields(r);
  for (const f of e) {
    if (f.wire===2) { const inner=Wire.fields(f.bytes); console.log(`f${f.number}{`, Wire.fields(f.bytes).map(x=>`f${x.number}=${x.wire===0?x.value:x.bytes.length+"B"}`).join(" "),'}'); }
    else console.log(`f${f.number}=${f.value}`);
  }
} catch(e){ console.log('err', e.message.slice(0,80)); }
conn.close(); process.exit(0);
