import * as Wire from './wire.mjs';
import { ArenaClient, CMD, stashArrangePayload, decodePushItems } from './arena.mjs';
import { solveCaptcha } from './captcha.mjs';
import { Stash } from './stash.mjs';
const c = new ArenaClient();
const acc0 = process.env.ACC;
let acc = await c.accountLogin(acc0, '11223344', null);
if (acc.ret === 1005) acc = await c.accountLogin(acc0, '11223344', await solveCaptcha());
await c.openLobby(await c.gameLogin(acc, acc0));
const inv = (c.connection.inventory || []).filter((x) => x.instanceId > 0n);
const st = new Stash(inv, { rows: Math.floor((c.stashCells || 400) / 8) });
// เรียก repackPlan ตรงๆ — มันหา rect ที่ของบังอยู่ + ย้ายได้เอง
for (const [w, h] of [[8, 8], [8, 4], [4, 4], [3, 3], [2, 2]]) {
  const pk = st.repackPlan(w, h, new Set());
  console.log(`${w}x${h}:`, pk ? `rect=${pk.rect.c},${pk.rect.r} ย้าย ${pk.moves.length} ชิ้น` : 'null');
  if (pk) {
    console.log('moves:', pk.moves.map((m) => `${m.instId.toString().slice(-4)}→${m.col},${m.row}(${m.w}x${m.h})`).join(' | '));
    const res = await c.requestWithReconnect(CMD.STASH_ARRANGE, stashArrangePayload(pk.moves, []));
    console.log('res:', res?.toString('hex') || '(empty=สำเร็จ)');
    await new Promise((s) => setTimeout(s, 1200));
    const pushes = (c.allPushes || c.connection.pushes || []).filter((p) => p.message === 0x8100001);
    for (const p of pushes.slice(-4)) {
      try {
        const hit = decodePushItems(p.payload).filter((x) => pk.moves.some((m) => String(m.instId) === String(x.instanceId)));
        if (hit.length) console.log('push:', hit.map((x) => `…${String(x.instanceId).slice(-4)} op${x.op} @${x.col},${x.row}`).join(' | '));
      } catch {}
    }
    break;
  }
}
process.exit(0);
