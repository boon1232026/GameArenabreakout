import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,100));} return out; };
const mails = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,1),Wire.integer(2,0)), 12000));
console.log('mails:', JSON.stringify(mails,(k,v)=>typeof v==='bigint'?String(v):v));
const mark = conn.pushes.length;
for (const [tag,pl] of [
  ['claim-all {f1:1,f3:1}', Wire.concat(Wire.integer(1,1),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0))],
  ['per-mail {f1:1,f2:id}', Wire.concat(Wire.integer(1,1),Wire.integer(2,mails[0]?.mailId||0n))],
]) {
  try { const r = await conn.request(CMD.MAIL_CLAIM, pl, 10000);
    console.log(`\n${tag} → ${r.length}B`); if (r.length) console.log(dump(r).map(l=>' '+l).join('\n').slice(0,500));
  } catch(e){ console.log(`${tag} → ${e.message.slice(0,45)}`); }
}
await new Promise(r=>setTimeout(r,2000));
for (const p of conn.pushes.slice(mark)) {
  console.log(`\npush 0x${p.message.toString(16)} ${p.payload.length}B:`);
  console.log(' hex:', p.payload.toString('hex'));
  console.log(dump(p.payload).map(l=>' '+l).join('\n').slice(0,800));
}
conn.close(); process.exit(0);
