import * as Wire from './wire.mjs';
import { ArenaClient, contactShopPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const myInst = new Set((conn.inventory||[]).map(x=>String(x.instanceId)));
for (const cid of [6, 9]) {
  for (let tab=0; tab<=6; tab++) {
    try {
      const r = await conn.request(0x80000d2, contactShopPayload(cid, tab), 8000);
      if (!r.length) { console.log(`cid${cid} tab${tab}: 0B`); continue; }
      const recs = Wire.fields(r).filter(t=>t.number===2&&t.wire===2);
      let instHits=0, uids=[];
      for (const e of recs.slice(0,5)) {
        const f=Wire.fields(e.bytes);
        uids.push(Number(Wire.number(f,1)));
      }
      // เช็ก instId ของเราอยู่ใน res ไหม
      const hex=r.toString('hex');
      for (const inst of myInst) {
        try { const b=Buffer.from(Wire.integer(1, BigInt(inst)).toString('hex').slice(2),'hex'); if(b.length>3&&hex.includes(b.toString('hex'))) instHits++; } catch{}
      }
      console.log(`cid${cid} tab${tab}: ${r.length}B recs=${recs.length} uids[${uids.join(',')}] myInstHits=${instHits}`);
    } catch(e){ console.log(`cid${cid} tab${tab}: ${e.message.slice(0,45)}`); }
  }
}
conn.close(); process.exit(0);
