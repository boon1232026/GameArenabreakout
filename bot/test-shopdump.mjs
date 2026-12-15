import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeContactList, contactShopPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (buf,d=0,out=[]) => { try{for(const f of Wire.fields(buf)){if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`);dump(f.bytes,d+2,out);out.push(' '.repeat(d)+'}');}else out.push(' '.repeat(d)+`f${f.number}=${f.value}`);}}catch(e){out.push(' '.repeat(d)+'RAW '+buf.toString('hex').slice(0,80));} return out; };
const cts = decodeContactList(await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 15000));
for (const cid of cts) {
  let raw;
  try { raw = await conn.request(CMD.CONTACT_SHOP, contactShopPayload(cid,0), 10000); } catch(e){ continue; }
  const entries = [...Wire.fields(raw)].filter(f=>f.number===2&&f.wire===2);
  if (!entries.length) continue;
  console.log(`\n=== cid ${cid}: ${entries.length} entries — ตัวแรก: ===`);
  console.log(dump(entries[0].bytes).map(l=>' '+l).join('\n'));
  // top-level fields ของ res
  console.log('top-level fields:', [...Wire.fields(raw)].map(f=>`f${f.number}`).join(' '));
  break;
}
conn.close(); process.exit(0);
