import * as fs from 'fs';
import * as Wire from './wire.mjs';
const buf = fs.readFileSync('/tmp/fvx_login.bin');
const f4 = Wire.fields(buf).find(t => t.number === 4 && t.wire === 2);
const bound = new Set(['301060018','301060003']); // ยืนยัน -89101
for (const e of Wire.fields(f4.bytes)) {
  if (e.number !== 2 || e.wire !== 2) continue;
  const it = Wire.fields(e.bytes);
  const idm = it.find(t => t.number === 1 && t.wire === 2);
  if (!idm) continue;
  const idf = Wire.fields(idm.bytes);
  const item = String(Wire.number(idf, 1)), inst = String(Wire.number(idf, 2));
  if (!bound.has(item) && !item.startsWith('201030') && item !== '408050004' && item !== '403050005' && item !== '404010001') continue;
  console.log('=== item', item, 'inst ...' + inst.slice(-6));
  for (const t of it) {
    if (t.number === 1 || t.number === 2) continue;
    if (t.wire === 2 && t.bytes.length > 40) console.log('  f'+t.number+' blob '+t.bytes.length+'B');
    else if (t.wire === 2) console.log('  f'+t.number+' hex '+t.bytes.toString('hex'), Wire.fields(t.bytes).map(x=>'f'+x.number).join(','));
    else console.log('  f'+t.number+' = '+t.value);
  }
}
