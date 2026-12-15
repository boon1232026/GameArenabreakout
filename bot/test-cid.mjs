import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const dump = (b,d=0,out=[]) => { try{for(const f of Wire.fields(b)){ if(f.wire===2){ const s=f.bytes.toString('utf8'); const asc=/^[\x20-\x7e\u0e00-\u0e7f]{3,}$/.test(s)?` "${s}"`:''; out.push(' '.repeat(d)+`f${f.number}{`+asc); dump(f.bytes,d+2,out); out.push(' '.repeat(d)+'}'); } else out.push(' '.repeat(d)+`f${f.number}=${BigInt.asIntN(64,f.value)}`); }}catch(e){out.push('RAW '+b.toString('hex').slice(0,100));} return out.join('\n'); };
const res = await conn.request(CMD.CONTACT_LIST, Buffer.alloc(0), 10000);
console.log(`${res.length}B\n${dump(res)}`);
conn.close(); process.exit(0);
