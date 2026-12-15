import { ArenaClient } from './arena.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
c.onLog = (m) => console.log(m);
const r = await c.run(email, password, null, {
  checkin: false,
  mail: true,
  contacts: { marginPct: Number(process.env.MARGIN ?? 8), maxOffers: 80, maxBuys: 3, sellUnder: 1 },
});
console.log('\n=== RESULT ===');
console.log(JSON.stringify(r, (k,v)=>typeof v==='bigint'?String(v):v, 2).slice(0, 3000));
process.exit(0);
