import { ArenaClient } from './arena.mjs';
const [email, password] = process.argv.slice(2);
const c = new ArenaClient();
c.onLog = (m) => console.log(m);
const r = await c.run(email, password, null, {
  checkin: false, mail: true,
  auto: { marginPct: 5, sellInv: true, sellUnder: 0 },
});
console.log(JSON.stringify(r.autoSell||r.auto||r, null, 1).slice(0,3000));
process.exit(0);
