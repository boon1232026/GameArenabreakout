import * as Wire from './wire.mjs';
import { ArenaClient, CMD } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const inv = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n && x.col!==undefined);
const x0 = inv.find(x=>/^[24]/.test(String(x.item)) && x.count===1) || inv[0];
console.log(`item ${x0.item} inst=${x0.instanceId} (${x0.col},${x0.row}) count=${x0.count}`);

// SELL_PRICE_CHECK ก่อน — req {f1:itemId, f2:qty, f3:price, f4:koen, f6:0}
for (const price of [1000, 500]) {
  try {
    const r = await conn.request(0x8f20017, Wire.concat(
      Wire.integer(1,x0.item), Wire.integer(2,1), Wire.integer(3,price), Wire.integer(4,403010001), Wire.integer(6,0)), 8000);
    console.log(`check @${price}:`, r.toString("hex"));
  } catch(e){console.log(`check @${price}: ${e.message.slice(0,60)}`);}
  await new Promise(r=>setTimeout(r,300));
}
conn.close(); process.exit(0);
