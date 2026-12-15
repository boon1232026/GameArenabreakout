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
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,90));} return out; };
for (const box of [1,6]) {
  const mails = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 10000));
  for (const m of mails) {
    console.log(`\nbox${box} mail ${String(m.mailId)} type=${m.box}`);
    // MAIL_READ ก่อน
    try { const rd = await conn.request(CMD.MAIL_READ, Wire.concat(Wire.integer(1,m.mailId),Wire.integer(2,0)), 8000);
      console.log(`  READ ${rd.length}B`); console.log(dump(rd).map(l=>'   '+l).join('\n').slice(0,700)); }
    catch(e){ console.log(`  READ: ${e.message.slice(0,40)}`); }
    // ลอง claim variants
    for (const [tag,pl] of [
      [`{f1:${box},f2:id,f3:0}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,m.mailId),Wire.integer(3,0))],
      [`{f1:${box},f2:id,f3:1}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,m.mailId),Wire.integer(3,1))],
      [`{f1:id}`, Wire.integer(1,m.mailId)],
      [`{f1:${box},f2:id,f4:1}`, Wire.concat(Wire.integer(1,box),Wire.integer(2,m.mailId),Wire.integer(4,1))],
    ]) {
      const mark = conn.pushes.length;
      try { const r = await conn.request(CMD.MAIL_CLAIM, pl, 8000);
        const after = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,box),Wire.integer(2,0)), 8000));
        console.log(`  claim ${tag} → ${r.length}B | เหลือ ${after.length} เมล ${r.length>10?'res:'+r.toString('hex').slice(0,50):''}`);
        if (!after.length) { for (const p of conn.pushes.slice(mark)) { let it=''; try{it=decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-6)}op${x.op}`).join('|');}catch{} if(it) console.log('   push:',it); } break; }
      } catch(e){ console.log(`  claim ${tag} → ${e.message.slice(0,40)}`); }
    }
  }
}
conn.close(); process.exit(0);
