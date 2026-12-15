import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (b,d=0,out=[]) => { try{for(const f of Wire.fields(b)){ if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`); dump(f.bytes,d+2,out); out.push(' '.repeat(d)+'}'); } else out.push(' '.repeat(d)+`f${f.number}=${BigInt.asIntN(64,f.value)}`); }}catch(e){out.push('RAW '+b.toString('hex').slice(0,100));} return out.join('\n'); };

const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 10000));
console.log('MY_ORDERS:', JSON.stringify(my));

for (const o of my) {
  try {
    const r = await conn.request(0x8f20031, Wire.integer(1,o.item), 8000);
    console.log(`\n0x8f20031 {f1:${o.item}} → ${r.length}B\n${dump(r).slice(0,500)}`);
  } catch(e){ console.log(`0x8f20031 {f1:${o.item}} → ${e.message.slice(0,50)}`); }
}

console.log('\n=== 0x8f20030 (empty) ===');
try { const r = await conn.request(0x8f20030, Buffer.alloc(0), 8000); console.log(`${r.length}B\n${dump(r).slice(0,2500)}`); }
catch(e){ console.log(e.message.slice(0,60)); }

conn.close(); process.exit(0);
