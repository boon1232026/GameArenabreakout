import fs from 'fs';
import * as Wire from './wire.mjs';
import { ArenaClient, decodeMailList } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';

const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) {
  console.log('[captcha] solving…');
  acc = await c.accountLogin(email, password, await solveCaptcha());
}
if (acc.ret !== 0) { console.log('login fail', JSON.stringify(acc).slice(0, 200)); process.exit(1); }
const game = await c.gameLogin(acc, email);
await c.openLobby(game);
const conn = c.connection;
console.log('[lobby] in —', email);

const dump = (buf, depth = 0) => {
  for (const f of Wire.fields(buf)) {
    if (f.wire === 2) {
      let inner = [];
      try { inner = [...Wire.fields(f.bytes)].filter(x => x.number > 0 && x.number < 1000); } catch {}
      if (f.bytes.length <= 96 && inner.length) {
        console.log(`${' '.repeat(depth)}f${f.number}: {`);
        dump(f.bytes, depth + 2);
        console.log(`${' '.repeat(depth)}}`);
      } else console.log(`${' '.repeat(depth)}f${f.number}: blob ${f.bytes.length}B ${JSON.stringify(f.bytes.toString('utf8').slice(0, 50))}`);
    } else console.log(`${' '.repeat(depth)}f${f.number}: ${f.value} (0x${f.value.toString(16)})`);
  }
};

console.log('=== MY_ORDERS 0x8f20022 ===');
try { dump(await conn.request(0x8f20022, Buffer.alloc(0), 20000)); }
catch (e) { console.log('err:', e.message); }

console.log('=== MAIL box 3 (ตลาด) ===');
try {
  const ml = decodeMailList(await conn.request(0x1d000011, Wire.concat(Wire.varint(0x08), Wire.varint(3)), 20000));
  console.log(JSON.stringify(ml));
} catch (e) { console.log('err:', e.message); }

console.log('=== INVENTORY ===');
const inv = conn.inventory || [];
console.log('count:', inv.length);
const j = (o) => JSON.stringify(o, (k, v) => typeof v === 'bigint' ? v.toString() : v);
for (const st of inv.slice(0, 30)) console.log(' ', j(st));

conn.close();
process.exit(0);
