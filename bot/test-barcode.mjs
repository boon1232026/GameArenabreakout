import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { console.log('[captcha]…'); acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const shopId = 700027;
for (const cmd of [0x80000d6,0x80000d7,0x80000d8,0x80000d9,0x80000da,0x80000db,0x80000dc,0x80000dd,0x80000de,0x80000df,0x8f30002,0x8f30001,0x8f30003]) {
  for (const req of [Wire.integer(1,shopId), Buffer.alloc(0)]) {
    try {
      const r = await conn.request(cmd, req, 5000);
      if (r.length || true) console.log(`0x${cmd.toString(16)} req=${req.length}B → ${r.length}B ${r.toString('hex').slice(0,60)}`);
      break; // ตอบแล้วลอง req รูปแบบต่อไปไม่ต้อง
    } catch(e){ if (!e.message.includes('timeout')) console.log(`0x${cmd.toString(16)} req=${req.length}B → ${e.message.slice(0,45)}`); }
  }
}
conn.close(); process.exit(0);
