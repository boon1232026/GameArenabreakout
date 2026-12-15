import { ArenaClient, CMD, vendorSellPayload, decodeVendorSell, vendorUnitPrice } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;

const npcT = await c.npcPriceTable();
console.log(`npc table: ${npcT.size} items`);
const koenBefore = (conn.inventory||[]).find(x=>x.item===403010001)?.count||0;
console.log(`koen: ${koenBefore}`);

// ขาย 3 ชิ้นแรกที่ NPC รับ
const sellable = (conn.inventory||[]).filter(x=>x.item!==403010001 && vendorUnitPrice(npcT,x.item)>0 && x.instanceId>0n).slice(0,3);
let gained = 0;
for (const st of sellable) {
  const unit = vendorUnitPrice(npcT, st.item);
  const { paid } = decodeVendorSell(await c.requestWithReconnect(CMD.CONTACT_BUY,
    vendorSellPayload(st.instanceId, st.count, unit*st.count)));
  gained += paid;
  console.log(`sold ${st.item}×${st.count} inst=${st.instanceId} → +${paid}`);
}

// relogin verify
conn.close();
await new Promise(r=>setTimeout(r,2000));
const c2 = new ArenaClient();
acc = await c2.accountLogin("intense51@e-record.com","11223344",null);
await c2.openLobby(await c2.gameLogin(acc,"intense51@e-record.com"));
const inv2 = c2.connection.inventory||[];
const koenAfter = inv2.find(x=>x.item===403010001)?.count||0;
const soldIds = new Set(sellable.map(s=>String(s.instanceId)));
const gone = sellable.filter(s=>!inv2.some(x=>String(x.instanceId)===String(s.instanceId)));
console.log(`\nkoen: ${koenBefore} → ${koenAfter} (+${koenAfter-koenBefore}, sold sum=${gained})`);
console.log(`ของหายจากคลัง: ${gone.length}/${sellable.length}`);
c2.connection.close(); process.exit(0);
