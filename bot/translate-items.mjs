import fs from 'fs';
const items = JSON.parse(fs.readFileSync('bot/items.json', 'utf8'));
const CHUNK = 40;
async function trBatch(names) {
  const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q='
    + encodeURIComponent(names.join('\n'));
  for (let t = 0; t < 4; t++) {
    try {
      const j = await (await fetch(url)).json();
      const out = j[0].map((s) => s[0]).join('').split('\n');
      if (out.length === names.length) return out;
    } catch {}
    await new Promise((r) => setTimeout(r, 800 * (t + 1)));
  }
  // fallback: ทีละชื่อ
  const out = [];
  for (const n of names) {
    try {
      const j = await (await fetch('https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=th&dt=t&q=' + encodeURIComponent(n))).json();
      out.push(j[0].map((s) => s[0]).join(''));
    } catch { out.push(null); }
    await new Promise((r) => setTimeout(r, 80));
  }
  return out;
}
let done = 0, failed = 0;
const needAll = items.filter((x) => x.name && !x.nameTh);
for (let i = 0; i < needAll.length; i += CHUNK) {
  const part = needAll.slice(i, i + CHUNK);
  const th = await trBatch(part.map((x) => x.name));
  part.forEach((x, k) => { if (th[k]?.trim()) x.nameTh = th[k].trim(); else failed++; });
  done += part.length;
  await new Promise((r) => setTimeout(r, 150));
}
fs.writeFileSync('bot/items.json', JSON.stringify(items, null, 1));
console.log(`แปล ${done} → สำเร็จ ${done - failed}, ล้ม ${failed}`);
