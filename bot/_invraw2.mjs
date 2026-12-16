import * as fs from 'fs';
import * as Wire from './wire.mjs';
const buf = fs.readFileSync('/tmp/fvx_login.bin');
const f4 = Wire.fields(buf).find(t => t.number === 4 && t.wire === 2);
const dump = (fs2, ind) => fs2.map(t => {
  if (t.wire === 2) return 'f'+t.number+'{'+dump(Wire.fields(t.bytes), ind+'  ')+'}';
  return 'f'+t.number+'='+t.value;
}).join('\n'+ind);
const want = new Set(['301060018','301060003','408050004','201030679','201070273','404010001','403050005','401040001','401030201']);
let n = 0;
for (const e of Wire.fields(f4.bytes)) {
  if (e.number !== 2 || e.wire !== 2) continue;
  const it = Wire.fields(e.bytes);
  const idm = it.find(t => t.number === 1 && t.wire === 2);
  if (!idm) continue;
  const idf = Wire.fields(idm.bytes);
  const item = String(Wire.number(idf, 1)), inst = String(Wire.number(idf, 2));
  if (!want.has(item) || n++ > 12) continue;
  console.log('=== item', item, 'inst ...'+inst.slice(-6));
  console.log('  idm:', dump(idf, '  '));
  const slm = it.find(t => t.number === 2 && t.wire === 2);
  if (slm) console.log('  slm:', dump(Wire.fields(slm.bytes), '  '));
  for (const t of it) if (t.number > 2) console.log('  itf'+t.number, t.wire === 2 ? 'hex:'+t.bytes.toString('hex') : '='+t.value);
}
