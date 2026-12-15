import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) { console.log('login fail'); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const J = (o) => JSON.stringify(o, (k,v)=>typeof v==='bigint'?v.toString():v);
const dump = (buf, d=0) => {
  try { for (const f of Wire.fields(buf)) {
    if (f.wire === 2) {
      const t = f.bytes.toString('utf8');
      if (/^[\x20-\x7e]{3,}$/.test(t)) console.log(' '.repeat(d)+`f${f.number} str "${t.slice(0,80)}"`);
      else { console.log(' '.repeat(d)+`f${f.number} {`); dump(f.bytes, d+2); console.log(' '.repeat(d)+'}'); }
    } else console.log(' '.repeat(d)+`f${f.number} = ${f.value}`);
  } } catch(e){ console.log(' '.repeat(d)+'(raw '+buf.toString('hex').slice(0,120)+')'); }
};

for (const cmd of [0x8f20014, 0x8f20041, 0x8f20010, 0x8f20011, 0x8f20012, 0x8f20013]) {
  try {
    const r = await conn.request(cmd, Buffer.alloc(0), 8000);
    console.log(`\n=== 0x${cmd.toString(16)} → ${r.length}B ===`); dump(r.subarray(0, 600));
  } catch(e){ console.log(`0x${cmd.toString(16)} → ${e.message.slice(0,50)}`); }
}
for (const box of [0,1,2,4,5,6]) {
  try {
    const m = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box), Wire.integer(2,0)), 8000));
    if (m.length) console.log(`\nmail box ${box}: ${m.length} ฉบับ`, J(m.slice(0,3)));
  } catch {}
}
conn.close(); process.exit(0);
