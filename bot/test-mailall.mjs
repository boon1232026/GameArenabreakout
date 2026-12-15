import * as Wire from './wire.mjs';
import { ArenaClient, CMD, decodeMailList, decodeMyOrders, decodePushItems, marketSellPayload } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
let acc = await c.accountLogin(email, password, null);
if (acc.ret === 1005) acc = await c.accountLogin(email, password, await solveCaptcha());
if (acc.ret !== 0) { console.log('login fail', acc.ret); process.exit(1); }
await c.openLobby(await c.gameLogin(acc, email));
const conn = c.connection;
const req = (op, p) => conn.request(op, p, 12000);
const P = (...fs) => Wire.concat(...fs);
const dump = (buf) => { const out=[]; const rec=(b,d)=>{ for(const f of Wire.fields(b)){ if(f.wire===2){out.push(' '.repeat(d)+`f${f.number}{`); rec(f.bytes,d+2); out.push(' '.repeat(d)+'}'); } else out.push(' '.repeat(d)+`f${f.number}=${f.value}`); } }; try{rec(buf,0);}catch(e){out.push('RAW '+buf.toString('hex').slice(0,120));} return out.join('\n'); };

// 1) all-box list like real client: {f2:2, f1:[1,2,8,3,6,10,4,9,5]}
console.log('== MAIL_LIST all-boxes (real client style) ==');
const all = await req(CMD.MAIL_LIST, P(Wire.integer(2,2), ...[1,2,8,3,6,10,4,9,5].map(b=>Wire.integer(1,b))));
console.log(dump(all).slice(0, 1500));

// 2) per-box scan 0-15
console.log('\n== per-box MAIL_LIST ==');
const nonempty = [];
for (let b=0; b<=15; b++) {
  try {
    const raw = await req(CMD.MAIL_LIST, P(Wire.integer(1,b), Wire.integer(2,0)));
    const mails = decodeMailList(raw);
    console.log(`box${b}: ${mails.length} mails (${raw.length}B)${mails.length?' *':''} ${raw.length<40?raw.toString('hex'):''}`);
    if (mails.length) nonempty.push(b);
  } catch(e){ console.log(`box${b}: ${e.message.slice(0,40)}`); }
}

// 3) 0x800010d {f1:3, f2:0} — opcode ที่ client จริงยิงก่อน claim
console.log('\n== 0x800010d variants ==');
for (const p of [P(Wire.integer(1,3),Wire.integer(2,0)), Buffer.alloc(0), P(Wire.integer(1,3))]) {
  try { const r = await req(0x800010d, p); console.log(`req=${p.toString('hex')||'∅'} → ${r.length}B`); if(r.length) console.log(dump(r).slice(0,600)); }
  catch(e){ console.log(`req=${p.toString('hex')||'∅'} → ${e.message.slice(0,50)}`); }
}

// 4) claim every non-empty box + box 3 always
for (const b of [...new Set([3, ...nonempty])]) {
  console.log(`\n== claim box ${b} ==`);
  const mark = conn.pushes.length;
  try {
    const r = await req(CMD.MAIL_CLAIM, P(Wire.integer(1,b),Wire.integer(2,0),Wire.integer(3,1),Wire.integer(4,0)));
    console.log(`claim res ${r.length}B${r.length?':\n'+dump(r).slice(0,500):''}`);
  } catch(e){ console.log('claim err', e.message.slice(0,60)); }
  await new Promise(r=>setTimeout(r,1200));
  for (const p of conn.pushes.slice(mark)) {
    let items=''; try { items = decodePushItems(p.payload).map(x=>`${x.item}@${String(x.instanceId).slice(-8)}op${x.op}x${x.count}`).join('|'); } catch{}
    console.log(`  push 0x${p.message.toString(16)} ${p.payload.length}B ${items}`);
  }
}

// 5) MY_ORDERS ยังค้างไหม
const my = decodeMyOrders(await req(0x8f20022, Buffer.alloc(0)));
console.log(`\nMY_ORDERS: ${my.length} →`, JSON.stringify(my));

// 6) ลองขาย item ที่เคย -89120
const inv = conn.inventory || [];
const pend = my.map(o=>o.item);
const victim = inv.find(i=>pend.includes(i.item));
if (victim) {
  console.log(`ลองขาย pending item=${victim.item} inst=${String(victim.instanceId).slice(-8)}`);
  try {
    const r = await req(CMD.MARKET_SELL, marketSellPayload([victim], victim.item, 999999));
    console.log(`sell res ${r.length}B ${r.toString('hex').slice(0,60)}`);
  } catch(e){ console.log('sell →', e.message.slice(0,60)); }
} else console.log('ไม่เจอ pending item ใน inventory');
conn.close(); process.exit(0);
