import * as Wire from './wire.mjs';
import { ArenaClient, CMD, contactShopPayload, decodeContactShop } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;

const offers = async (tab) => {
  const e = decodeContactShop(await conn.request(CMD.CONTACT_SHOP, contactShopPayload(6, tab), 10000));
  return e;
};
const sig = (list) => list.map(o=>o.shopId||o.offerId||o.item).slice(0,8).join(",");
const b0 = await offers(0), b1 = await offers(1);
console.log(`ก่อน refresh: tab0=${b0.length} offer [${sig(b0)}] | tab1=${b1.length} offer [${sig(b1)}]`);

// ยิง 0x80000d6 {f1:6} = "ได้รับไอเท็ม"
const r = await conn.request(0x80000d6, Wire.integer(1, 6), 8000).catch(e=>({err:e.message}));
console.log("d6 res:", r instanceof Buffer ? `${r.length}B` : JSON.stringify(r));

await new Promise(r2=>setTimeout(r2,800));
const a0 = await offers(0), a1 = await offers(1);
console.log(`หลัง refresh: tab0=${a0.length} offer [${sig(a0)}] | tab1=${a1.length} offer [${sig(a1)}]`);
console.log("tab0 เปลี่ยน:", sig(b0)!==sig(a0), "| tab1 เปลี่ยน:", sig(b1)!==sig(a1));
conn.close(); process.exit(0);
