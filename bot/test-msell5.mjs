import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMyOrders, decodeBatchBook, marketBatchBookPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const c = new ArenaClient();
let acc = await c.accountLogin("intense51@e-record.com","11223344",null);
if (acc.ret === 1005) acc = await c.accountLogin("intense51@e-record.com","11223344",await solveCaptcha());
await c.openLobby(await c.gameLogin(acc,"intense51@e-record.com"));
const conn = c.connection;
const pending = new Set(decodeMyOrders(await conn.request(0x8f20022, Buffer.alloc(0),8000)).map(o=>o.item));
const cands = (conn.inventory||[]).filter(x=>x.item!==403010001 && x.instanceId>0n && x.col!==undefined && !pending.has(x.item));

// batch book ทุก itemId เดียวในคลัง
const ids = [...new Set(cands.map(x=>x.item))].slice(0,200);
const books = decodeBatchBook(await conn.request(CMD.MARKET_BOOK_BATCH||0x8f20034,
  marketBatchBookPayload ? marketBatchBookPayload(ids) : Wire.concat(...ids.map(i=>Wire.blob(1,Wire.concat(Wire.integer(1,i),Wire.integer(2,0))))), 15000));
const haveMkt = new Set([...books.entries()].filter(([,b])=>b?.levels?.length).map(([k])=>k));
console.log(`items with market: ${haveMkt.size}/${ids.length}`);
const sellable = cands.filter(x=>haveMkt.has(x.item));
console.log("sellable:", sellable.slice(0,6).map(x=>`${x.item}@low${books.get(x.item).levels[0].price}`).join(" "));

const x0 = sellable[0];
if (!x0) { console.log("nothing sellable"); process.exit(0); }
const low = books.get(x0.item).levels[0].price;
const price = low-1;
const inst = Wire.blob(5, Wire.concat(Wire.integer(1,0), Wire.integer(2,x0.instanceId), Wire.integer(3,1)));
const inner = Wire.concat(
  Wire.integer(2,1), Wire.integer(3,price), Wire.integer(4,403010001),
  Wire.integer(6,1), Wire.integer(7,1), Wire.integer(8,Math.round(price*0.065)),
  Wire.integer(1,x0.item), inst);
const r = await conn.request(0x8f20020, Wire.blob(1,inner), 8000);
const e=Wire.fields(r);const err=e.find(t=>t.number===1&&t.wire===2);
const code=err?Number(BigInt.asIntN(64,Wire.number(Wire.fields(err.bytes),1))):null;
console.log(`${x0.item} @${price}: ${code!==null?'err '+code:'SUCCESS '+r.toString("hex").slice(0,90)}`);
conn.close(); process.exit(0);
