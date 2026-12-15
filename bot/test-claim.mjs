import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList, decodePushItems } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,80));} return out; };
for (const box of [1,3]) {
  const raw = await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 12000);
  console.log(`\n=== box${box} list ${raw.length}B ===`);
  console.log(dump(raw).map(l=>' '+l).join('\n').slice(0,700));
  const mails = decodeMailList(raw);
  for (const m of mails) {
    for (const [tag,pl] of [
      [`{f1:${box},f2:${m.mailId}}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,m.mailId))],
      [`{f1:${box},f2:${m.mailId},f3:1}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,m.mailId),Wire.integer(3,1))],
      [`{f1:${box},f2:0,f3:1,f4:0}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0))],
    ]) {
      const mark = conn.pushes.length;
      try { const r = await conn.request(CMD.MAIL_CLAIM, pl, 10000);
        console.log(`claim ${tag} → ${r.length}B ${r.toString('hex').slice(0,80)}`);
        await new Promise(r2=>setTimeout(r2,1200));
        for (const p of conn.pushes.slice(mark)) {
          let it=''; try{it=decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}`).join('|');}catch{}
          console.log(`   push 0x${p.message.toString(16)} ${p.payload.length}B ${it}`);
        }
      } catch(e){ console.log(`claim ${tag} → ${e.message.slice(0,45)}`); }
    }
  }
}
conn.close(); process.exit(0);
