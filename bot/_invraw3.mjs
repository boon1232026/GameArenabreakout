import * as fs from 'fs';
import * as Wire from './wire.mjs';
const buf = fs.readFileSync('/tmp/fvx_login.bin');
const f4 = Wire.fields(buf).find(t => t.number === 4 && t.wire === 2);
const want = new Set(['301060018','301060003','408050004','201030679','201070273','403050005','202030005','401030202','201040406']);
for (const e of Wire.fields(f4.bytes)) {
  if (e.number !== 2 || e.wire !== 2) continue;
  const it = Wire.fields(e.bytes);
  const idm = it.find(t => t.number === 1 && t.wire === 2);
  if (!idm) continue;
  const idf = Wire.fields(idm.bytes);
  const item = String(Wire.number(idf, 1)), inst = String(Wire.number(idf, 2));
  if (!want.has(item)) continue;
  const slm = it.find(t => t.number === 2 && t.wire === 2);
  const slf = slm ? Wire.fields(slm.bytes) : [];
  const flat = slf.map(t => t.wire === 2 ? `f${t.number}{${Wire.fields(t.bytes).map(x=>`f${x.number}=${x.value||x.bytes.toString('hex')}`).join(',')}}` : `f${t.number}=${t.value}`).join(' ');
  const extra = it.filter(t => t.number > 2).map(t => `it.f${t.number}=${t.wire===2?t.bytes.toString('hex'):t.value}`).join(' ');
  console.log(item, '...'+inst.slice(-6), '| slm:', flat, extra ? '| '+extra : '');
}
