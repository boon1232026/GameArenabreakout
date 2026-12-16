// คำนวณช่องว่างในคลัง (กริด 8 คอลัมน์ × N แถว; col/row เริ่มที่ 1) — pcap 12_38_11
//
// เซิร์ฟเวอร์บอกแค่ "จุดยึด" (มุมซ้ายบน) ของแต่ละชิ้น ไม่บอกขนาด และบอทไม่มีตารางขนาด item
// จึงใช้ "เงา" แบบระวังไว้ก่อน: ช่อง (x,y) อาจถูกชิ้น A ที่ยึด (c,r) ทับอยู่ ก็ต่อเมื่อ
//   c<=x, r<=y, อยู่ในขนาดสูงสุดที่เป็นไปได้ของ A และสี่เหลี่ยม [c..x]×[r..y] ไม่มีจุดยึดของชิ้นอื่น
// (ถ้า A ทับช่องนั้นจริง สี่เหลี่ยมนั้นอยู่ในตัว A ทั้งหมด → มีจุดยึดชิ้นอื่นไม่ได้)
// ช่องที่ไม่มีเงาของชิ้นไหนเลย = ว่างแน่นอน. ชิ้นที่ขายออกไปยังนับเป็นจุดยึด "ผี" เพื่อกันเงาของชิ้นข้างเคียง
// (ตอนนั้นมันอยู่ตรงนั้นจริง ชิ้นอื่นจึงไม่ได้ทับจุดนั้นแน่)
import fs from 'node:fs';

export const STASH_W = 8;
// คอลัมน์ 8 ใช้วางของไม่ได้ — ไม่เคยเห็นของอยู่ col 8 (ทั้งคลังจริงและ pcap จัดระเบียบ 172 ชิ้น)
// และลองย้ายไป col 8 → -80052 เสมอ → เซิร์ฟเวอร์วางของได้แค่ col 1-7
export const USABLE_W = 7;
const SIZE_FILE = 'bot/item-sizes.json';
// ขนาดที่พิสูจน์แล้วจาก pcap (w,h ตอนไม่หมุน)
const SEED_SIZES = { 403010001: [1, 1], 408030020: [1, 1], 408140014: [2, 1] };

let sizeCache = null;
export function knownSizes() {
  if (!sizeCache) {
    sizeCache = { ...SEED_SIZES };
    try { Object.assign(sizeCache, JSON.parse(fs.readFileSync(SIZE_FILE, 'utf8'))); } catch {}
  }
  return sizeCache;
}
export function learnSize(item, w, h) {
  if (!(w >= 1 && h >= 1 && w <= STASH_W && h <= 8 && w * h <= 64)) return; // กันค่าเพี้ยนจากแหล่งภายนอก
  const s = knownSizes();
  const cur = s[item];
  if (cur && cur[0] * cur[1] <= w * h) return;
  s[item] = [w, h];
  try { fs.writeFileSync(SIZE_FILE, JSON.stringify(s)); } catch {}
}

// อนุมานขนาดสูงสุดของแต่ละชนิดจากช่องว่างระหว่างจุดยึด (เกมแพ็กของชิดกัน):
// ชิ้น A ยึด (c,r) — ถ้ามีจุดยึดอื่นที่ (c, r+gap) → A สูง ≤ gap; ถ้าที่ (c+gap, r) → A กว้าง ≤ gap
// ใช้จุดยึดของทุกชิ้นในคลังหา upper bound แล้วจำไว้ — cap หดจาก 6×6/8×8 → ขนาดใกล้จริง
export function learnFromAnchors(items) {
  const grid = items.filter((x) => x.col !== undefined && !(x.container && Number(x.container) !== 0));
  const s = knownSizes();
  let changed = false;
  for (const a of grid) {
    let wB = 0, hB = 0;
    for (const b of grid) {
      if (b === a) continue;
      if (b.row === a.row && b.col > a.col) wB = wB ? Math.min(wB, b.col - a.col) : b.col - a.col;
      if (b.col === a.col && b.row > a.row) hB = hB ? Math.min(hB, b.row - a.row) : b.row - a.row;
    }
    // เรียนเฉพาะ bound ที่เห็นครบ 2 แกน (มีจุดยึดขวาและล่าง) — bound ครึ่งเดียวอาจใหญ่กว่า heuristic เดิม → cap โตผิด
    const w = Math.min(wB, 8), h = Math.min(hB, 8);
    const cur = s[a.item];
    if (wB && hB && (!cur || cur[0] * cur[1] > w * h)) { s[a.item] = [w, h]; changed = true; }
  }
  if (changed) { sizeCache = s; try { fs.writeFileSync(SIZE_FILE, JSON.stringify(s)); } catch {} }
}

// ขนาดสูงสุดที่เป็นไปได้ตามหมวด (เผื่อไว้กว้าง — ยิ่งกว้างยิ่งปลอดภัย)
export function sizeCap(item, group) {
  const k = knownSizes()[item];
  if (k) { const m = Math.max(k[0], k[1]); return [m, m, true]; } // ไม่รู้ว่าหมุนหรือไม่ → ใช้ด้านยาวทั้งสองแกน
  const p = Math.floor(item / 1e6);
  if (p === 202 || p === 403) return [1, 1];
  if (p === 101 || p === 801) return [8, 8]; // ปืนหมุนได้ (แนวนอน 8×3 / แนวตั้ง 3×8) — cap ต้องครอบทั้งสองแนว กันช่องว่างปลอม
  if (p === 201) return [6, 6]; // ชิ้นส่วนปืนยาวสุด ~6 (ลำกล้อง 1×6/ราง 2×6) — เผื่อทั้งสองแนว กันช่องว่างปลอมใต้ของยาว
  if (p === 104) return [2, 2];
  if (p === 401 || p === 404) return [3, 3];
  if (p === 408) return [4, 4];
  if (p === 301) {
    if (group === 'armor' || group === 'armorhanging') return [4, 4];
    if (group === 'helmet' || group === 'earphone') return [3, 3];
    return [7, 7]; // กระเป๋า/ริก ~6×7 เผื่อหมุน
  }
  return [8, 8];
}

// ขนาดที่ต้องเผื่อให้ของรางวัล (เซิร์ฟเวอร์วางเอง — ถ้าไม่มีที่ = -80061)
export function rewardBlock(item, qty, group) {
  const p = Math.floor(item / 1e6);
  if (p === 202) return [1, 1];
  if (p === 104) return [Math.min(STASH_W, qty), Math.ceil(qty / STASH_W)];
  if (p === 101 || p === 801) return [7, 2];
  if (p === 401 || p === 404) return [Math.min(STASH_W, 2 * qty), 2 * Math.ceil(2 * qty / STASH_W)];
  if (p === 301) {
    if (group === 'armor' || group === 'armorhanging') return [4, 4];
    if (group === 'helmet' || group === 'earphone') return [3, 3];
    if (group === 'bag') return [6, 7];
  }
  return [4, 4];
}

const key = (c, r) => c + ',' + r;

export class Stash {
  // items: [{item, instanceId, count, container, col, row}] — ใช้เฉพาะชิ้นบนกริดหลัก (container=0 มีพิกัด)
  constructor(items, { rows, groupOf } = {}) {
    this.groupOf = groupOf || (() => undefined);
    this.anchors = new Map();   // "c,r" → instId (รวมจุดยึดผี)
    this.live = new Map();      // instId → {item, instanceId, count, col, row, cap:[w,h], exact}
    this.reserved = new Map();  // tag → {c, r, w, h}
    this.parents = new Set();   // instId ที่มีของซ้อนอยู่ข้างใน (แม็กมีกระสุน/ปืนมีชิ้นส่วน) — ขาย NPC ไม่ได้ตรงราคา
    let maxRow = 0;
    learnFromAnchors(items); // เรียนขนาดจริงจากช่องว่างระหว่างจุดยึดก่อนสร้าง cap
    for (const x of items) {
      if (x.container && Number(x.container) > 1) this.parents.add(String(x.container));
      if (x.col === undefined || (x.container && Number(x.container) !== 0)) continue;
      this.add(x, false);
      maxRow = Math.max(maxRow, x.row);
    }
    this.rows = rows || maxRow; // ไม่รู้ความสูงคลัง → ถือว่าจบที่แถวล่างสุดที่มีของ (ระวังไว้ก่อน)
    this.dirty = true;
  }

  add(x, exact, w, h) {
    const id = String(x.instanceId);
    const cap = exact ? [w, h] : sizeCap(x.item, this.groupOf(x.item)).slice(0, 2);
    this.live.set(id, { item: x.item, instanceId: x.instanceId, count: x.count || 1, col: x.col, row: x.row, dur: x.dur || 0, cap, exact: !!exact });
    this.anchors.set(key(x.col, x.row), id);
    this.dirty = true;
  }

  remove(instId) { if (this.live.delete(String(instId))) this.dirty = true; }

  // sync จาก INV_PUSH (decodePushItems): op 2 = ออกจากคลัง, op 1 = เข้าคลังพร้อมพิกัด
  applyPushes(pushItems) {
    for (const p of pushItems) {
      const id = String(p.instanceId);
      if (p.op === 2) this.remove(id);
      else if (p.op === 3 && this.live.has(id)) {
        this.live.get(id).count = p.count; // จำนวนในกองเปลี่ยน (เช่น เงิน)
        const it = this.live.get(id); // op=3 ยังพาตำแหน่งใหม่มาด้วย (push หลัง 0x800001f จัดคลัง = op3 ทั้งกระดาน)
        if (p.col !== undefined && (it.col !== p.col || it.row !== p.row)) {
          it.col = p.col; it.row = p.row; // จุดยึดเดิมคงไว้เป็น "ผี" — ของข้างเคียงทับจุดนั้นไม่ได้อยู่แล้ว
          this.anchors.set(key(p.col, p.row), id);
          this.dirty = true;
        }
      }
      else if (p.op === 1 && p.col !== undefined && !Number(p.container || 0)) {
        const cur = this.live.get(id);
        if (cur) { // ของเดิมย้ายตำแหน่ง (0x800001f จัดคลัง) — อัปเดตจุดยึด
          if (cur.col !== p.col || cur.row !== p.row) {
            this.anchors.delete(key(cur.col, cur.row));
            cur.col = p.col; cur.row = p.row;
            this.anchors.set(key(p.col, p.row), id);
            this.dirty = true;
          }
        } else {
          const rsv = [...this.reserved.entries()].find(([, b]) => b.c === p.col && b.r === p.row);
          if (rsv) { this.reserved.delete(rsv[0]); this.add(p, true, rsv[1].w, rsv[1].h); }
          else this.add(p, false);
        }
      }
    }
  }

  // cell map: "x,y" → [instId ที่อาจทับช่องนี้]
  shadows() {
    if (!this.dirty) return this.map;
    const map = new Map();
    const put = (x, y, id) => { const k = key(x, y); const a = map.get(k); if (a) a.push(id); else map.set(k, [id]); };
    for (const [id, a] of this.live) {
      let limitX = Math.min(STASH_W + 1, a.col + a.cap[0]);
      const maxY = Math.min(this.rows, a.row + a.cap[1] - 1);
      for (let y = a.row; y <= maxY && limitX > a.col; y++) {
        for (let x = a.col; x < limitX; x++) {
          const other = this.anchors.get(key(x, y));
          if (other && other !== id && !a.exact) { limitX = x; break; }
          put(x, y, id);
        }
      }
    }
    this.map = map; this.dirty = false;
    return map;
  }

  inGrid(c, r, w, h) { return c >= 1 && r >= 1 && c + w - 1 <= USABLE_W && r + h - 1 <= this.rows; }
  hitsReserved(c, r, w, h) {
    for (const b of this.reserved.values())
      if (c < b.c + b.w && b.c < c + w && r < b.r + b.h && b.r < r + h) return true;
    return false;
  }
  // ชิ้นที่อาจทับสี่เหลี่ยมนี้ (Set ของ instId)
  blockers(c, r, w, h) {
    const map = this.shadows();
    const out = new Set();
    for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++)
      for (const id of map.get(key(x, y)) || []) out.add(id);
    return out;
  }
  freeCells() {
    const map = this.shadows();
    let n = 0;
    for (let y = 1; y <= this.rows; y++) for (let x = 1; x <= USABLE_W; x++)
      if (!map.has(key(x, y)) && !this.hitsReserved(x, y, 1, 1)) n++;
    return n;
  }

  // หาที่ว่างแน่นอนขนาด w×h (ไล่จากล่างขึ้นบน — โซนของจิปาถะอยู่ท้ายคลัง)
  findBlock(w, h) {
    for (let r = this.rows - h + 1; r >= 1; r--) for (let c = 1; c + w - 1 <= USABLE_W; c++) {
      if (this.hitsReserved(c, r, w, h)) continue;
      if (!this.blockers(c, r, w, h).size) return { c, r };
    }
    return null;
  }

  // แผนเคลียร์ที่แบบ "ลงขายตลาด": ของที่ลงขายออกจากคลังทันที ไม่มีกองเงินกลับมา
  // → แค่หา w×h ที่ของขวางอยู่ขายได้หมด เลือกชุดที่เสียมูลค่าน้อยสุด (ไม่ต้องจำลองกองเงิน)
  planFreeSimple(w, h, valueOf) {
    let best = null;
    const seen = new Set();
    for (let r = this.rows - h + 1; r >= 1; r--) for (let c = 1; c + w - 1 <= USABLE_W; c++) {
      if (this.hitsReserved(c, r, w, h)) continue;
      const ids = [...this.blockers(c, r, w, h)].sort();
      if (!ids.length) continue;
      const sig = ids.join('|');
      if (seen.has(sig)) continue;
      seen.add(sig);
      let cost = 0, ok = true;
      const sell = [];
      for (const id of ids) {
        const it = this.live.get(id);
        const v = this.parents.has(id) ? null : valueOf(it);
        if (v === null || v === undefined) { ok = false; break; }
        cost += v + 1; sell.push(it);
      }
      if (ok && (!best || cost < best.cost)) best = { c, r, cost, sell };
    }
    return best;
  }

  // ไม่มีที่ว่าง → หาชุดของที่ "ขาย NPC แล้วได้ที่ว่าง w×h จริง" ถูกที่สุด
  // กติกาเซิร์ฟเวอร์ (pcap 12_38_11): ขาย NPC 1 ครั้ง = ของหายไป แต่เกิด "กองเงินใหม่ 1×1" ที่ช่องว่างแรกสุด
  // (ไล่ซ้าย→ขวา บน→ล่าง) → ขายของ 1×1 ไม่ได้ที่เพิ่มเลย ต้องขายของหลายช่อง และเผื่อแถวบนให้กองเงินลง
  // valueOf(liveItem) → มูลค่าที่เสียถ้าขายทิ้ง (number) หรือ null = ห้ามขาย
  planFree(w, h, valueOf) {
    const map = this.shadows();
    const cellFree = (x, y, removed, taken) => {
      const k = key(x, y);
      if (taken && taken.has(k)) return false;
      if (this.hitsReserved(x, y, 1, 1)) return false;
      for (const id of map.get(k) || []) if (!removed.has(id)) return false;
      return true;
    };
    const simulate = (removed) => {
      // กองเงินใหม่ลงช่องว่าง "แรกสุด" ทีละกอง — ใช้ช่องที่เรามั่นใจว่าว่าง (ถ้ามีช่องว่างจริงก่อนหน้านั้นยิ่งดี)
      const taken = new Set();
      let need = removed.size;
      for (let y = 1; y <= this.rows && need > 0; y++) for (let x = 1; x <= USABLE_W && need > 0; x++)
        if (cellFree(x, y, removed, null)) { taken.add(key(x, y)); need--; }
      for (let r = this.rows - h + 1; r >= 1; r--) for (let c = 1; c + w - 1 <= USABLE_W; c++) {
        let ok = true;
        for (let y = r; y < r + h && ok; y++) for (let x = c; x < c + w; x++)
          if (!cellFree(x, y, removed, taken)) { ok = false; break; }
        if (ok) return { c, r };
      }
      return null;
    };
    let best = null;
    const seen = new Set();
    for (let hh = h; hh <= h + 4; hh++) for (let ww = w; ww <= Math.min(USABLE_W, w + 2); ww++)
      for (let r = this.rows - hh + 1; r >= 1; r--) for (let c = 1; c + ww - 1 <= USABLE_W; c++) {
        if (this.hitsReserved(c, r, ww, hh)) continue;
        const ids = [...this.blockers(c, r, ww, hh)].sort();
        if (!ids.length) continue;
        const sig = ids.join('|');
        if (seen.has(sig)) continue;
        seen.add(sig);
        let cost = 0, ok = true;
        const sell = [];
        for (const id of ids) {
          const it = this.live.get(id);
          const v = this.parents.has(id) ? null : valueOf(it);
          if (v === null || v === undefined) { ok = false; break; }
          cost += v + 1; sell.push(it);
        }
        if (!ok || (best && cost >= best.cost)) continue;
        const pos = simulate(new Set(ids));
        if (pos) best = { c: pos.c, r: pos.r, cost, sell };
      }
    return best;
  }

  reserve(tag, c, r, w, h) { this.reserved.set(tag, { c, r, w, h }); }
  release(tag) { this.reserved.delete(tag); }

  // แผนย้ายของแบบ "จัดระเบียบ" (0x800001f — server รับเฉพาะชิ้นที่ย้ายจริง, res ว่าง = สำเร็จ):
  // หา rect w×h ที่ของขวางอยู่ → ถ้าชิ้นที่บังทุกชิ้นรู้ขนาดจริง + ไม่ล็อก → จำลองย้ายไปช่องว่างอื่น
  // คืน {moves:[{instId,col,row,qty,w,h}], rect:{c,r}, stuck:[items]} หรือ null — ย้ายน้อยสุด
  // stuckOk(it): ส่งมา = ยอมรับ rect ที่ปนชิ้นย้ายไม่ได้ (caller ขายออกเอง) — เลือก rect ที่ต้องขายน้อยสุด
  repackPlan(w, h, lockedIds = new Set(), stuckOk = null) {
    const kSizes = knownSizes();
    const map = this.shadows();
    const movable = (id) => { const it = this.live.get(String(id)); return it && kSizes[it.item] && !lockedIds.has(String(id)); };
    let best = null;
    for (let r = this.rows - h + 1; r >= 1; r--) for (let c = 1; c + w - 1 <= USABLE_W; c++) {
      if (this.hitsReserved(c, r, w, h)) continue;
      const bl = [...this.blockers(c, r, w, h)];
      if (!bl.length) continue; // ว่างอยู่แล้ว = findBlock เจอก่อน
      const stuck = bl.filter((id) => !movable(id)).map((id) => this.live.get(String(id)));
      if (stuck.length && (!stuckOk || stuck.some((it) => !stuckOk(it)))) continue; // มีชิ้นย้าย+ขายไม่ได้ → rect นี้เปิดไม่ได้
      if (best && (stuck.length > best.stuck.length || (stuck.length === best.stuck.length && bl.length >= best.nbl))) continue;
      const moved = new Set(bl.filter(movable).map(String));
      // ช่องห้ามวาง = เงาของชิ้นที่ไม่ได้ย้าย + rect เป้าหมาย + reserved
      // (ชิ้นที่ย้ายออกทั้งหมด → เงาเดิมของมันหาย ช่องนั้นว่างได้)
      const forbid = new Set();
      for (const [cell, ids] of map) if (ids.some((id) => !moved.has(String(id)))) forbid.add(cell);
      for (let y = r; y < r + h; y++) for (let x = c; x < c + w; x++) forbid.add(key(x, y));
      for (const b of this.reserved.values()) for (let y = b.r; y < b.r + b.h; y++) for (let x = b.c; x < b.c + b.w; x++) forbid.add(key(x, y));
      const fits = (cc, rr, ww, hh) => {
        if (cc + ww - 1 > USABLE_W || rr + hh - 1 > this.rows) return false;
        for (let y = rr; y < rr + hh; y++) for (let x = cc; x < cc + ww; x++) if (forbid.has(key(x, y))) return false;
        return true;
      };
      const ms = bl.filter(movable).map((id) => { const it = this.live.get(String(id)); const k = kSizes[it.item]; return { it, w: k[0], h: k[1] }; })
        .sort((a, b) => b.w * b.h - a.w * a.h);
      const moves = []; let ok = true;
      for (const m of ms) {
        let at = null;
        for (let y = 1; y + m.h - 1 <= this.rows && !at; y++) for (let x = 1; x + m.w - 1 <= USABLE_W; x++)
          if (fits(x, y, m.w, m.h)) { at = { x, y }; break; }
        if (!at) { ok = false; break; }
        for (let y = at.y; y < at.y + m.h; y++) for (let x = at.x; x < at.x + m.w; x++) forbid.add(key(x, y));
        moves.push({ instId: m.it.instanceId, col: at.x, row: at.y, qty: m.it.count, w: m.w, h: m.h });
      }
      if (ok) {
        best = { moves, rect: { c, r }, stuck, nbl: bl.length };
        if (!stuck.length) return best; // ย้ายล้วน = ดีสุดแล้ว เลิกหา
      }
    }
    return best;
  }

  // บันทึกผลย้ายของ (moves จาก repackPlan / push op3) ลงโมเดล — จุดยึดเดิมคงไว้เป็น "ผี"
  // (ของข้างเคียงทับจุดนั้นไม่ได้อยู่แล้ว — เงาจะได้ไม่ขยาย) + ชิ้นที่ย้ายถือว่าวางด้วยขนาดจริง
  applyLayout(moves) {
    for (const m of moves) {
      const it = this.live.get(String(m.instId));
      if (!it || (it.col === m.col && it.row === m.row)) continue;
      if (m.w) { it.cap = [m.w, m.h]; it.exact = true; }
      it.col = m.col; it.row = m.row;
      this.anchors.set(key(m.col, m.row), String(m.instId));
      this.dirty = true;
    }
  }

  // สำเนาสำหรับ dry-run (live entries แชร์ object — ห้ามแก้ count)
  clone() {
    const s = new Stash([], { rows: this.rows, groupOf: this.groupOf });
    s.anchors = new Map(this.anchors);
    s.live = new Map(this.live);
    s.reserved = new Map(this.reserved);
    s.parents = new Set(this.parents);
    s.dirty = true;
    return s;
  }

  // เอาของจำลอง (เช่น กองเงินจากการขาย NPC) ลงช่องว่างแรก ๆ ไล่ซ้าย→ขวา บน→ล่าง n ช่อง
  occupyFirstFree(n, mkItem, mkId = '$m') {
    for (let y = 1; y <= this.rows && n > 0; y++) for (let x = 1; x <= USABLE_W && n > 0; x++) {
      if (this.hitsReserved(x, y, 1, 1) || this.blockers(x, y, 1, 1).size) continue;
      this.add({ instanceId: mkId + n, item: mkItem, count: 1, col: x, row: y }, true, 1, 1);
      n--;
    }
  }
}
