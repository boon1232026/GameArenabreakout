import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
process.env.DUMP_LOGIN = '/tmp/ab-login.bin';
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;

const my = decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0), 12000));
const pending = new Set(my.map(o=>o.item));
console.log('pending items:', [...pending].join(','));

// dump raw record structure of each inventory item, mark pending
const inv = conn.inventory || [];
const fs = await import('node:fs');
const raw = fs.readFileSync('/tmp/ab-login.bin');
console.log('login payload', raw.length, 'B');
const dumpItem = (bytes) => {
  const lines = [];
  const rec = (b,d)=>{ for(const f of Wire.fields(b)){ if(f.wire===2){ lines.push(' '.repeat(d)+`f${f.number}{`); rec(f.bytes,d+2); lines.push(' '.repeat(d)+'}'); } else lines.push(' '.repeat(d)+`f${f.number}=${BigInt.asIntN(64,f.value)}`); } };
  rec(bytes,0); return lines.join('\n');
};
if (raw) {
  const f4 = Wire.fields(raw).find(t=>t.number===4&&t.wire===2);
  let shownP = 0, shownN = 0;
  for (const e of Wire.fields(f4?.bytes||Buffer.alloc(0))) {
    if (e.number!==2||e.wire!==2) continue;
    const it = Wire.fields(e.bytes);
    const idm = it.find(t=>t.number===1&&t.wire===2);
    const idf = idm?Wire.fields(idm.bytes):[];
    const itemId = Number(Wire.number(idf,1));
    const isPend = pending.has(itemId);
    if (isPend && shownP<6) { shownP++; }
    else if (!isPend && shownN<1 && shownP>0) { shownN++; }
    else continue;
    console.log(`\n=== item=${itemId} inst=${Wire.number(idf,2)} ${isPend?'[PENDING -89120]':'[normal]'} ===`);
    console.log(dumpItem(e.bytes).slice(0,900));
  }
}
conn.close(); process.exit(0);
