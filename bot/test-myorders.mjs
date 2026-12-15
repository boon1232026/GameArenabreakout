import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,80));} return out; };
for (const [cmd,pl,tag] of [
  [0x8f20022, Wire.integer(1,0), 'MY_ORDERS f1:0'],
  [0x8f20022, Wire.integer(1,3), 'MY_ORDERS f1:3'],
  [0x8f20033, Buffer.from([0x08,0x01]), 'ORDER_DETAIL'],
]) {
  try { const r = await conn.request(cmd, pl, 10000);
    console.log(`\n=== ${tag} ${r.length}B ===`); console.log(dump(r).map(l=>' '+l).join('\n').slice(0,1500));
  } catch(e){ console.log(`${tag}: ${e.message.slice(0,40)}`); }
}
conn.close(); process.exit(0);
