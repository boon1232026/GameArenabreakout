import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeOrderBook, decodeMailList, decodePushItems, marketBookPayload, marketBuyStackPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const ITEM = 201040124;
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) { acc = await c.accountLogin(email, password, await solveCaptcha()); }
if (acc.ret !== 0) process.exit(1);
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const low = decodeOrderBook(await conn.request(CMD.MARKET_BOOK, marketBookPayload(ITEM), 15000))
  .filter(l=>l.item===ITEM).sort((a,b)=>a.price-b.price)[0]?.price;
console.log('low:', low);
await conn.request(CMD.MARKET_BUY_STACK, marketBuyStackPayload(ITEM, 1, low+5), 15000);
for (let w=1; w<=10; w++) {
  await new Promise(r=>setTimeout(r,4000));
  const pInfo = (c.allPushes||[]).slice(-6).map(p=>`0x${p.message.toString(16)}/${p.payload.length}B`).join(' ');
  let box3 = 0;
  try { box3 = decodeMailList(await conn.request(CMD.MAIL_LIST, Wire.concat(Wire.integer(1,3),Wire.integer(2,0)), 8000)).length; } catch{}
  const items = (c.allPushes||[]).flatMap(p=>{try{return p.message===0x8100001?decodePushItems(p.payload):[]}catch{return[]}})
    .filter(x=>x.op===1||x.op===3).map(x=>`${x.item}@${String(x.instanceId).slice(-6)}`);
  console.log(`[${w*4}s] mail3=${box3} items=[${items.slice(-5).join(',')}] pushes:${pInfo}`);
  if (box3>0) break;
}
conn.close(); process.exit(0);
