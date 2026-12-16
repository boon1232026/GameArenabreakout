// Arena Breakout headless client — ported from com.arena.reward (decompiled Bm auto bot)
// Flow: accountLogin (intlgame API) -> gameLogin -> TGCP lobby socket -> RPC (checkin/rewards/...) -> logout
// Usage:
//   node bot/arena.mjs run <email> <pass> [--ticket T --randstr R]
//   node bot/arena.mjs batch <csv> [--limit N] [--delay MS]
//   node bot/arena.mjs probe <email> <pass>   # login HTTP only, no lobby
import net from 'node:net';
import https from 'node:https';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as Wire from './wire.mjs';
import { solveCaptcha, closeCaptcha } from './captcha.mjs';
import { Stash, STASH_W, knownSizes, learnSize, rewardBlock } from './stash.mjs';

const SDK_VERSION = '1.24.03.222';
const LOBBY_HOST = process.env.AB_LOBBY_HOST || 'prod-lobby.arenabreakout.com';
const LOBBY_PORT = Number(process.env.AB_LOBBY_PORT || 20001);

const DEFAULT_CONFIG = {
  ACCOUNT_APP_ID: 'beb4f77bd84ce512092d73ae9cd60fdf',
  ACCOUNT_SDK_KEY: '4479ee269ede1b83d10059a1649bff3b',
  GAME_ID: '29013',
  SDK_KEY: 'cc25830e86ce99bfbf7871513d8a94fe',
};

const CMD = {
  HANDSHAKE_REQ: 4097, HANDSHAKE_RES: 4098,
  AUTH_REQ: 8193, AUTH_RES: 8194,
  LOGIN_DONE: 24578,
  GAMEPLAY: 16403,
  KEEPALIVE: 36865,
  CLOSE_REQ: 20481, SESSION_CLOSED: 20482,
  GAMEPLAY_LOGIN: 0x8000001,
  LOBBY_READY: 0x34000110,
  ACTIVITY_CATALOG: 0xb000001,
  ENTRY_REWARD_CLAIM: 0x8010558,
  CHECKIN_STATUS: 0x8010559,
  CHECKIN_CLAIM: 0x801055a,
  // market RPCs (captured via PCAPdroid from real game session)
  MARKET_LIST: 0x8f20029,     // query sell listings for an item type
  MARKET_BUY: 0x8f20028,      // buy a listing by order id (non-fungible items)
  MARKET_BUY_STACK: 0x8f20017, // buy N units at a price level (fungible items)
  MARKET_BOOK: 0x8f20032,     // order book (price ladder + qty)
  MARKET_SELL: 0x8f20020,     // list own item for sale
  MARKET_SELL_STACK: 0x8f20040, // sell N units from a stackable (fungible) stack
  MARKET_ORDER_PUSH: 0x8f20037, // server push: new sell order created {f1:{f1:orderId}}
  MARKET_COLLECT: 0x8f20041,    // collect market proceeds, even when none are available (empty request)
  MARKET_SETTLE: 0x8f20014,     // market acknowledgement after collect (empty request in capture)
  MARKET_BATCH_BOOK: 0x8f20034, // batch ladder query for many item types at once
  MARKET_QUOTE: 0x8f40111,      // สมุดราคาหลาย item + ความทนทาน (หน้าแลกของสายข่าว)
  MARKET_QUICK_BUY: 0x8f40112,  // "เติมวัตถุดิบ" — ซื้อแล้วลงคลังทันทีตามตำแหน่งที่ระบุ
  MAIL_LIST: 0x1d000011,      // mailbox list per box type (f1: box 3=market)
  MAIL_READ: 0x1d000012,      // single mail detail (f1: mailId)
  MAIL_CLAIM: 0x8010673,      // claim mail attachments (f1:box, f3:1=claim all)
  // สายข่าว (NPC contacts) — fixed-price buy, items delivered via market mail
  CONTACT_LIST: 0x80000d1,    // req 0B → res f1[] contact ids
  CONTACT_SHOP: 0x80000d2,    // req {f1:contactId, f2:tab} → res f2[] offers
  CONTACT_DETAIL: 0x80000d3,  // req {f1:shopId, f2:1, f3:{price,kind}} → res {item, offerInstId}
  CONTACT_BUY: 0x80000d4,     // req {f2:2, f1:{offerInstId, qty, price, kind}} → res {paid}
  CONTACT_GET_ITEMS: 0x80000d6, // req {f1:contactId} → res empty — ปุ่ม "ได้รับไอเท็ม" เผย offer จำกัดเวลา (pcap 02_33_35)
  NPC_PRICE_TABLE: 0x8f40701, // req {f1:1} → res f2[]{itemId, f3, f4, f5} — ตารางราคาอ้างอิง (vendor ซื้อที่ f5/5)
  CONTACT_GIFT: 0x800010d,    // req {f1:cid, f2:0} → res f2[]{f1{f1{f1{itemId,f3:qty}}},f2:id} — ปุ่ม "ได้รับไอเท็ม" ของฟรีต่อสายข่าว
  STASH_ARRANGE: 0x800001f,   // req {f3[]:instId นอกกริด, f1:0, f2[]:{f3:flag,f4:{f1:col,f2:row},f5:0,f6:1,f1:instId,f2:qty}, f4:0} → res 0B + INV_PUSH
};

const MARKET_KIND = 403010001; // market/currency kind constant seen in every market payload
const CONTACT_NAMES = { 3: 'ดิค วินสัน', 6: 'สายข่าวกระสุน', 7: 'เอวิต้า', 9: 'สายข่าวเกียร์', 101: 'สายข่าวพรีเมียม' }; // cid → ชื่อ (pcap 12_38_11: ดิค = cid 3; 6=กระสุน, 7=ยา)
const cName = (cid) => CONTACT_NAMES[cid] || `สายข่าว #${cid}`;

class UserError extends Error {}
class RpcError extends UserError {
  constructor(code) { super(`game server replied code ${code}`); this.code = code; }
}

const uuid32 = () => crypto.randomUUID().replaceAll('-', '');
const qs = (pairs) => pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

function httpsPost(url, bodyStr) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = https.request({
      method: 'POST', hostname: u.hostname, path: u.pathname + u.search,
      headers: {
        'Content-Type': 'application/json', Accept: 'application/json',
        'User-Agent': `INTLSDK/${SDK_VERSION}`,
        'Content-Length': Buffer.byteLength(bodyStr),
      },
      timeout: 20000,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try { resolve({ status: res.statusCode, json: JSON.parse(text) }); }
        catch { reject(new UserError(`server replied HTTP ${res.statusCode}: ${text.slice(0, 200)}`)); }
      });
    });
    req.on('timeout', () => req.destroy(new UserError('HTTP timeout')));
    req.on('error', reject);
    req.end(bodyStr);
  });
}

function gameplayLoginPayload(token, pf) {
  const cred = Wire.concat(Wire.blob(1, token), Wire.blob(2, pf));
  const ver = Wire.concat(Wire.integer(1, 72059810274869252n), Wire.blob(2, '1.0.516.516.4'));
  const dev = Wire.concat(Wire.blob(1, 'Android'), Wire.blob(2, 'Reward client'));
  const inner = Wire.concat(
    Wire.integer(13, 2), Wire.integer(14, 10), Wire.integer(15, 0), Wire.integer(17, 0),
    Wire.integer(1, 1), Wire.integer(18, 0), Wire.blob(3, cred), Wire.integer(19, 1),
    Wire.blob(4, ver), Wire.integer(22, 250616), Wire.blob(5, dev), Wire.integer(24, 1),
    Wire.blob(7, Buffer.alloc(0)), Wire.blob(8, Buffer.alloc(0)), Wire.integer(21, 0));
  return Wire.blob(1, inner);
}

// --- market RPC payloads/decoders (layout from PCAPdroid capture) ---
function marketListPayload(item) {
  return Wire.concat(
    Wire.integer(2, MARKET_KIND), Wire.integer(6, 0), Wire.integer(10, 0),
    Wire.integer(3, 1), Wire.integer(7, 0), Wire.integer(11, 0),
    Wire.integer(4, 20), Wire.integer(8, 0), Wire.integer(12, 0),
    Wire.integer(1, item), Wire.integer(5, 0), Wire.integer(9, 0));
}

function marketBuyPayload(orderId, item) {
  return Wire.concat(Wire.integer(1, MARKET_KIND), Wire.integer(2, orderId), Wire.integer(3, item));
}

// req (captured): {f1:itemType, f2:qty, f3:price, f4:kind, f6:durability}
// res: {f2:?, f3:boughtQty, f4:paidPrice} — server fills at best price ≤ f3
function marketBuyStackPayload(item, qty, price, dur = 0) {
  return Wire.concat(
    Wire.integer(1, item), Wire.integer(2, qty), Wire.integer(3, price),
    Wire.integer(4, MARKET_KIND), Wire.integer(6, dur));
}
function decodeBuyStackRes(buf) {
  const f = Wire.fields(buf);
  // f3 ขาดได้เมื่อ status ล้มเหลว — default ต้องเป็น 0 ไม่งั้นรายงาน "ซื้อได้" มั่ว (จ่าย 0 ของไม่เข้า)
  return { status: Number(Wire.number(f, 2)), bought: Number(Wire.number(f, 3, 0n)), paid: Number(Wire.number(f, 4)) };
}

// 0x8f20032 MARKET_BOOK req จริง (pcap 03_35_15 s82): flat {f1:itemId, f2:durability, f3:kind}
// — client ส่ง durability ของชิ้นไปกรอง order book (เกราะ dur ต่างกันราคาต่างกัน)
function marketBookPayload(item, dur = 0) {
  return Wire.concat(Wire.integer(1, item), Wire.integer(2, dur), Wire.integer(3, MARKET_KIND));
}

// res: repeated f2 { f1: orderId, f2: itemType, f3: kind, f4: price, f5[]: extras }
function decodeMarketListings(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    out.push({ orderId: Wire.number(e, 1), item: Number(Wire.number(e, 2)), price: Number(Wire.number(e, 4)) });
  }
  return out;
}

// req: repeated f1 { f1: itemType, f2: durability } — batch ladder query for a whole category
function marketBatchBookPayload(items) {
  return Wire.concat(...items.map((it) => Wire.blob(1, Wire.concat(
    Wire.integer(1, typeof it === 'object' ? it.item : it),
    Wire.integer(2, typeof it === 'object' ? (it.dur ?? 0) : 0)))));
}

// res: repeated f2 { f1: itemType, f2: durability?, f3[]: {f2:price, f11:item, f13:kind, f14:qty}, f6: totalQty }
function decodeBatchBook(buf) {
  const out = new Map();
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    const item = Number(Wire.number(e, 1));
    const dur = Number(Wire.number(e, 2));
    const levels = [];
    let total = 0;
    for (const g of e) {
      if (g.number === 3 && g.wire === 2) {
        const lv = Wire.fields(g.bytes);
        levels.push({ price: Number(Wire.number(lv, 2)), item: Number(Wire.number(lv, 11)), qty: Number(Wire.number(lv, 14)) });
      } else if (g.number === 6) total = Number(Wire.number(e, 6));
    }
    levels.sort((a, b) => a.price - b.price);
    out.set(item, { item, dur, levels, total });
  }
  return out;
}

// mail list res: f2[] { f1: {f1:boxType(30002=market), f2:mailId, f4:recvTs, f5:expireTs}, f2:count }
function decodeMailList(buf) {
  // res f2[] = 1 กล่อง: { f1[]: จดหมาย, f2: box } — จดหมาย: f1 template, f2 mailId, f4 recvTs, f5 expTs,
  // f6 สถานะ (1=อ่านแล้ว, 2=รับ/จบแล้ว), f8=1 มีของแนบ, f20=1 ใหม่ (pcap 12_38_11)
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    for (const inner of Wire.fields(f.bytes)) {
      if (inner.number !== 1 || inner.wire !== 2) continue;
      const m = Wire.fields(inner.bytes);
      const f10 = m.find((t) => t.number === 10 && t.wire === 2);
      const tf = f10 ? Wire.fields(f10.bytes) : [];
      out.push({ box: Number(Wire.number(m, 1)), mailId: Wire.number(m, 2), recvTs: Number(Wire.number(m, 4)), expTs: Number(Wire.number(m, 5)),
        state: Number(Wire.number(m, 6, 0n)), attach: Number(Wire.number(m, 8, 0n)) === 1,
        title: Wire.bytes(tf, 2)?.toString('utf8') || undefined });
    }
  }
  return out;
}
// จดหมายที่ยังมีของแนบรอรับ (ยังไม่รับ + ยังไม่หมดอายุ)
const mailClaimable = (m) => m.attach && m.state !== 2 && (!m.expTs || m.expTs > Date.now() / 1000);

// claim res: f2[] { f1: mailId, f2: status, f4[]: ต้นไม้ของแนบ, f8: template } — 1 record ต่อจดหมายที่รับสำเร็จ
// ของแนบซ้อนกันได้ (ปืน→ชิ้นส่วน→กระสุน): ใบ = { f1:itemId, f2?:instId, f3:count }
// คลังเต็ม = ไม่มี f2 เลย (+ push 0x8100004 {70})
function decodeMailClaim(buf) {
  const items = [];
  const walk = (bytes, depth) => {
    if (depth > 14) return;
    let fs_;
    try { fs_ = Wire.fields(bytes); } catch { return; }
    const id = fs_.find((t) => t.number === 1 && t.wire === 0);
    if (id && id.value >= 100000000n && id.value < 10000000000n) {
      items.push({ item: Number(id.value), count: Number(Wire.number(fs_, 3, 1n)) });
      return;
    }
    for (const t of fs_) if (t.wire === 2 && t.bytes.length) walk(t.bytes, depth + 1);
  };
  let mails = 0;
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    mails++;
    for (const g of Wire.fields(f.bytes)) if (g.number === 4 && g.wire === 2) walk(g.bytes, 0);
  }
  items.mails = mails;
  return items;
}

// res: repeated f3 { f2: price, f11: itemType, f13: kind, f14: qty }
function decodeOrderBook(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 3 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    out.push({ price: Number(Wire.number(e, 2)), item: Number(Wire.number(e, 11)), qty: Number(Wire.number(e, 14)) });
  }
  return out;
}

// req: blob(1, { f2:totalQty, f3:askPrice, f4:kind, f6:1, f7:durability, f8:fee, f1:itemType, f5[]:{f2:instId, f3:qty, f1:0} })
// verified vs pcap 02_48_16 s129: เกราะ 401040001 ×4@376 → f7=120(dur) f8=48; ของถูก@95 → f7=0 f8=8
// fee ≈ max(8, round(มูลค่า/32)+1): 1504→48, 1104→36, 660→22, 95→8; res f2{f2:price,f10:orderId,f11:item}
// fee จริงคิดจากราคามาตรฐาน (ref) ไม่ใช่ราคาขาย: qty × ceil(ref/32), ขั้นต่ำ 8
// ยืนยัน pcap: เกราะ 4×ceil(376/32)=48, 301098043 ceil(38848/32)=1214 (ขาย 32829 แต่ fee จาก ref)
const marketFee = (refPerUnit, qty) => Math.max(8, qty * Math.ceil(refPerUnit / 32));
// ลำดับ field ตาม pcap s=129 (15_ธ.ค._02_48_16, ×4 @376) ทีละไบต์:
//   f1{ f5{f1:0,f2:instId,f3:qty} ×N, f7:dur, f8:fee, f1:item, f2:total, f3:price, f4:kind, f6:1 }
// อย่าเรียง field ใหม่ — กลุ่มที่เขียนต่างลำดับโดน -81204/-89113 (อ่าน instId ผิดตำแหน่ง)
function marketSellPayload(instances, item, price, dur = 0, ref = 0, fee = undefined) {
  const total = instances.reduce((s, i) => s + i.count, 0);
  const inner = Wire.concat(
    ...instances.map((i) => Wire.blob(5, Wire.concat(Wire.integer(1, 0), Wire.integer(2, i.instanceId), Wire.integer(3, i.count)))),
    Wire.integer(7, dur), Wire.integer(8, fee ?? marketFee(ref || price, total)), Wire.integer(1, item),
    Wire.integer(2, total), Wire.integer(3, price), Wire.integer(4, MARKET_KIND), Wire.integer(6, 1));
  return Wire.blob(1, inner);
}

// sell N units of a stackable item — 0x8f20040 จริงจาก pcap (s151/s165 ใน 21_27_42):
// f1{ f2:0,
//     f3{ f2:qty, f3:price, f4:koen, f6:1, f7:durability(ของ stackable=0), f8:fee,
//         f1:itemId, f5{f2:instId|0(=stack), f3:qty, f1:0} },
//     f1:instId,
//     f5?{ f1{f1:instId, f2:0, f3:1, f4{f1:col,f2:row}, f5:0} } }   ← optional position ref
// res: f2{ f2{f2:price, f3:2, f10:orderId, f11:itemId, f12:expiryTs, f13:koen, f14:qty, f15:qty} }
// หมายเหตุ: f8 = ค่าลงขาย ≈ max(8, round(มูลค่า/32)+1) (ขาย 30@22 → f8=22, ขาย@552×2 → f8=36)
function marketSellStackPayload(instanceId, item, qty, price, stackQty = qty, stackIdx = 1, dur = 0, ref = 0, fee = undefined, pos = undefined) {
  const spec = Wire.blob(3, Wire.concat(
    Wire.integer(2, qty), Wire.integer(3, price), Wire.integer(4, MARKET_KIND),
    Wire.integer(6, 1), Wire.integer(7, dur), Wire.integer(8, fee ?? marketFee(ref || price, qty)),
    Wire.integer(1, item),
    Wire.blob(5, Wire.concat(Wire.integer(2, 0), Wire.integer(3, qty), Wire.integer(1, 0))))); // f5.f2 = 0 (stack marker) ตาม pcap s=162 — ใส่ instId จะโดน -80001
  const parts = [Wire.integer(2, 0), spec, Wire.integer(1, instanceId)];
  // กองอิสระบนกริดคลังต้องส่ง f5{f1{instId, 0, 1, f4{col,row}, 0}} = พิกัดต้นทางของกอง ตาม pcap s=151 — ไม่ส่งจะโดน -80001
  // (pcap s=162 มี f6{ f3:ชนิดคอนเทนเนอร์, f4:1, f1:instId } = กรณีกระสุนอยู่ในแม็ก — เราขายเฉพาะกองบนกริด)
  if (pos) parts.push(Wire.blob(5, Wire.blob(1, Wire.concat(
    Wire.integer(1, instanceId), Wire.integer(2, 0), Wire.integer(3, 1),
    Wire.blob(4, Wire.concat(Wire.integer(1, pos.c), Wire.integer(2, pos.r))),
    Wire.integer(5, 0)))));
  return Wire.blob(1, Wire.concat(...parts));
}

// sell res: f1 { f1: signedResultCode } — negative = rejected (returns code, throws on failure)
function checkSellRes(buf) {
  const f1 = Wire.fields(buf).find((t) => t.number === 1 && t.wire === 2);
  if (!f1) return 0n;
  const code = Wire.number(Wire.fields(f1.bytes), 1, 0n);
  const signed = BigInt.asIntN(64, code);
  if (signed < 0n) throw new RpcError(signed);
  return signed;
}

// ── สายข่าว (NPC contacts) ─────────────────────────────────────────────
// 0x80000d1 CONTACT_LIST: req 0B → res f2[] {f1:contactId, f2:unlocked?, f5:refreshTs, f9:tier}
function decodeContactList(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    out.push(Number(Wire.number(e, 1)));
  }
  return out;
}

// 0x80000d2 CONTACT_SHOP: req {f1:contactId, f2:tab} → res f2[] entries
// entry: {f1:shopId, f2:{f1:rewardItem, f2:qty}, f3[]:cost{f1:itemOrKind, f2:qty, f3:qty}, f15:expiryTs}
function contactShopPayload(contactId, tab = 0) {
  return Wire.concat(Wire.integer(1, contactId), Wire.integer(2, tab));
}
function decodeContactShop(buf) {
  const out = [];
  const parseOffer = (e) => {
    const costs = [];
    let reward = null, rewardQty = 1;
    for (const g of e) {
      if (g.number === 2 && g.wire === 2) {
        const c = Wire.fields(g.bytes);
        reward = Number(Wire.number(c, 1)); rewardQty = Number(Wire.number(c, 2, 1n));
      }
      if (g.number === 3 && g.wire === 2) {
        const c = Wire.fields(g.bytes);
        costs.push({ item: Number(Wire.number(c, 1)), qty: Number(Wire.number(c, 2)), qty2: Number(Wire.number(c, 3)) });
      }
    }
    out.push({
      shopId: Number(Wire.number(e, 1)), item: reward, itemQty: rewardQty, costs,
      val1: Number(Wire.number(e, 6)), val2: Number(Wire.number(e, 7)),
      expiry: Number(Wire.number(e, 15)),
    });
  };
  for (const f of Wire.fields(buf)) {
    if (f.number === 2 && f.wire === 2) parseOffer(Wire.fields(f.bytes));
    // barter-type shops wrap offers in f10.f5[] (เช่น cid=3) — เห็นใน pcap 21_27_42
    if (f.number === 10 && f.wire === 2) {
      for (const g of Wire.fields(f.bytes)) {
        if (g.number === 5 && g.wire === 2) parseOffer(Wire.fields(g.bytes));
      }
    }
  }
  return out;
}

// 0x80000d3 OFFER_DETAIL: req {f1:shopId, f2:1, f3:{f1:0,f2:koenPrice,f3:0,f4:kind}}
// res: {f2:contactId, f3:shopId, f5:{f1:{f1:item, f2:offerInstId, f3:qty}, f2:{f6,f7}}}
function contactDetailPayload(shopId, koenPrice) {
  return Wire.concat(
    Wire.integer(2, 1),
    Wire.blob(3, Wire.concat(Wire.integer(1, 0), Wire.integer(2, koenPrice), Wire.integer(3, 0), Wire.integer(4, MARKET_KIND))),
    Wire.integer(1, shopId));
}
function decodeContactDetail(buf) {
  const e = Wire.fields(buf);
  const f5 = e.find((t) => t.number === 5 && t.wire === 2);
  if (!f5) {
    // error response: {f1:{f1:code}} — เช่น -42061 = offer ถูกซื้อไปแล้ว
    const f1 = e.find((t) => t.number === 1 && t.wire === 2);
    const code = f1 ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(f1.bytes), 1))) : 0;
    return { error: code };
  }
  const a = Wire.fields(f5.bytes);
  const g = a.find((t) => t.number === 1 && t.wire === 2);
  if (!g) return null;
  const it = Wire.fields(g.bytes);
  const b = a.find((t) => t.number === 2 && t.wire === 2);
  const bf = b ? Wire.fields(b.bytes) : [];
  return {
    item: Number(Wire.number(it, 1)), offerInstId: Wire.number(it, 2), qty: Number(Wire.number(it, 3, 1n)),
    p1: Number(Wire.number(bf, 6)), p2: Number(Wire.number(bf, 7)),
  };
}

// 0x80000d4 CONTACT_BUY: req {f2:2, f1:{f4:kind, f5:0, f1:offerInstId, f2:qty, f3:price}, f5:0}
// res: {f2:{f1:kind, f2:paid}}
function contactBuyPayload(offerInstId, qty, price) {
  return Wire.concat(
    Wire.integer(2, 2),
    Wire.blob(1, Wire.concat(
      Wire.integer(4, MARKET_KIND), Wire.integer(5, 0),
      Wire.integer(1, offerInstId), Wire.integer(2, qty), Wire.integer(3, price))),
    Wire.integer(5, 0));
}
function decodeContactBuy(buf) {
  const e = Wire.fields(buf);
  const f2 = e.find((t) => t.number === 2 && t.wire === 2);
  if (!f2) return { paid: 0 };
  return { paid: Number(Wire.number(Wire.fields(f2.bytes), 2)) };
}

// 0x800010d CONTACT_GIFT "ได้รับไอเท็ม": req {f1:cid, f2:0}
// res: f2[]{f1{f1{f1{itemId,f3:qty},f2{meta}},f2:id}} — ของฟรี (res 0B = ยังไม่ถึงเวลา/เก็บแล้ว)
const contactGiftPayload = (cid) => Wire.concat(Wire.integer(1, cid), Wire.integer(2, 0));
function decodeContactGift(buf) {
  const out = [];
  for (const rec of Wire.fields(buf)) {
    if (rec.number !== 2 || rec.wire !== 2) continue;
    // เดินลงไปหา leaf {itemId, f3:qty} — records ซ้อน f1 หลายชั้น
    let cur = rec.bytes;
    for (let d = 0; d < 4; d++) {
      const inner = Wire.fields(cur).find((t) => t.number === 1 && t.wire === 2);
      if (!inner) break;
      const leaf = Wire.fields(inner.bytes);
      if (leaf.some((t) => t.number === 1 && t.wire === 0)) {
        out.push({ item: Number(Wire.number(leaf, 1)), qty: Number(Wire.number(leaf, 3, 1n)) });
        break;
      }
      cur = inner.bytes;
    }
  }
  return out;
}

// 0x80000d4 VENDOR SELL: req f1[]{instId, qty, expectedKoen, koen, 0} + f2:channel, f5:0
// (pcap 12_38_11 s171 ยืนยัน: ขายด้วย instId, f2:2 — 0x8f40bb1 ที่เคยคิดว่าเป็น "ขายตามช่องกริด" คือรายงาน ping ไม่ใช่การขาย)
// res: {f2:{f1:403010001, f2:paidTotal}} — ขายของให้ NPC รับ koen ทันที (batch ได้: pcap s120 ขาย 5 ชิ้น)
// f2:1 = ขายให้สายข่าว (pcap 02_42_43 — ขายผ่านหน้าร้านดิค), f2:2 = ขายจากคลังตรง — ราคาเท่ากัน = floor(priceTable.f5 / 5)
function vendorSellPayload(items, channel = 1) {
  // items: [{instId, qty, expectedKoen}] หรือ (instId, qty, expectedKoen) ชิ้นเดียว
  if (!Array.isArray(items)) items = [{ instId: items, qty: arguments[1], expectedKoen: arguments[2] }];
  return Wire.concat(
    ...items.map((x) => Wire.blob(1, Wire.concat(
      Wire.integer(3, x.expectedKoen), Wire.integer(4, MARKET_KIND), Wire.integer(5, 0),
      Wire.integer(1, x.instId), Wire.integer(2, x.qty)))),
    Wire.integer(2, channel), Wire.integer(5, 0));
}

function decodeVendorSell(buf) {
  // res: f2[]{f1:koen, f2:paid} — batch คืนหลาย record (ตามลำดับที่ส่ง) → รวมทั้งหมด + แจกต่อ record
  let paid = 0;
  const records = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    const r = { koen: Number(Wire.number(e, 1)), paid: Number(Wire.number(e, 2)) };
    records.push(r); paid += r.paid;
  }
  return { paid, records };
}

// 0x8f40701 NPC price table: res f2[]{f1:itemId, f3, f4, f5}
// vendor ซื้อกลับที่ floor(f5/5) — f3/f4 = ราคาอ้างอิงตลาด (f4 ≈ ราคากลางปัจจุบัน)
function decodeNpcPriceTable(buf) {
  const out = new Map();
  for (const rec of Wire.fields(buf)) {
    if (rec.number !== 2 || rec.wire !== 2) continue;
    const r = Wire.fields(rec.bytes);
    const g = (n) => Number(Wire.number(r, n));
    out.set(g(1), { ref: g(3), mid: g(4), vendor: g(5) });
  }
  return out;
}
const vendorUnitPrice = (npcTable, itemId) => Math.floor((npcTable.get(itemId)?.vendor || 0) / 5);

// 0x80000d3 BARTER exchange: req {f2:1, f3[]:{f1:materialInstId, f2:1, f3:0, f4:materialItemId}, f1:shopId}
// res: {f2:contactId, f3:shopId, f4:1, f5[]:{f1:{item, instId, qty}, f2:{...}}} — ของแลกได้เข้าคลังตรง
// (เห็นใน pcap 21_27_42 — materials = instId ของเราเอง 1 record ต่อ 1 ชิ้น)
function contactExchangePayload(shopId, materials) {
  return Wire.concat(
    Wire.integer(2, 1),
    ...materials.map((m) => Wire.blob(3, Wire.concat(
      Wire.integer(1, m.instId), Wire.integer(2, m.qty ?? 1),
      Wire.integer(3, 0), Wire.integer(4, m.itemId)))),
    Wire.integer(1, shopId));
}

// 0x800001f STASH_ARRANGE (pcap 17_ธ.ค._05_15_55 s=82 — ปุ่ม "จัดระเบียบคลัง", frame LZ4 extra=01000300):
// client คิดเลย์เอาต์เองแล้ว commit ของทุกชิ้นบนกริดครั้งเดียว — server แค่ตรวจแล้ว push ตำแหน่งใหม่
// layout[] = {instId, col, row, qty} ของทุกชิ้นบนกริด; offGridIds = instId ที่อยู่นอกกริด (ซ้อนใน container/บนตัวละคร)
// record = {f3:flag(0), f4:{f1:col,f2:row}, f5:0, f6:1, f1:instId, f2:qty} — flag=1 เห็นใน 31/172 ชิ้น (คาดว่าหมุน)
function stashArrangePayload(layout, offGridIds) {
  return Wire.concat(
    ...offGridIds.map((id) => Wire.integer(3, id)),
    Wire.integer(1, 0),
    ...layout.map((r) => Wire.blob(2, Wire.concat(
      Wire.integer(3, r.flag || 0),
      Wire.blob(4, Wire.concat(Wire.integer(1, r.col), Wire.integer(2, r.row))),
      Wire.integer(5, 0), Wire.integer(6, 1),
      Wire.integer(1, BigInt(r.instId)), Wire.integer(2, r.qty || 1)))),
    Wire.integer(4, 0));
}
function decodeContactExchange(buf) {
  const out = { items: [] };
  const e = Wire.fields(buf);
  if (!e.some((t) => t.number === 5)) {
    const f1 = e.find((t) => t.number === 1 && t.wire === 2);
    out.error = f1 ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(f1.bytes), 1))) : 0;
    return out;
  }
  for (const f5 of e.filter((t) => t.number === 5 && t.wire === 2)) {
    const a = Wire.fields(f5.bytes);
    const g = a.find((t) => t.number === 1 && t.wire === 2);
    if (!g) continue;
    const it = Wire.fields(g.bytes);
    const mb = a.find((t) => t.number === 2 && t.wire === 2);
    const mf = mb ? Wire.fields(mb.bytes) : [];
    out.items.push({ item: Number(Wire.number(it, 1)), instanceId: Wire.number(it, 2), count: Number(Wire.number(it, 3, 1n)),
      dur: Number(Wire.number(mf, 6, 0n)), maxDur: Number(Wire.number(mf, 7, 0n)) });
  }
  return out;
}

// 0x8f40111 MARKET_QUOTE (pcap 12_38_11): req f3[]{f1:item, f2:qty, f3:durability}
// res f2[]{f1:item, f4:price, f6:qtyAtLevel, f7:tick, f8:durability} — สมุดราคาหลาย item ในครั้งเดียว (แยกตามความทนทาน)
function quotePayload(reqs) {
  return Wire.concat(...reqs.map((q) => Wire.blob(3, Wire.concat(
    Wire.integer(1, q.item), Wire.integer(2, q.qty || 1), Wire.integer(3, q.dur || 0)))));
}
function decodeQuote(buf) {
  const out = [], seen = new Set();
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    const q = { item: Number(Wire.number(e, 1)), price: Number(Wire.number(e, 4)), qty: Number(Wire.number(e, 6)),
      tick: Number(Wire.number(e, 7)), dur: Number(Wire.number(e, 8, 0n)) };
    const k = `${q.item}:${q.dur}:${q.price}`;
    if (seen.has(k) || !q.price) continue; // ขอ item ซ้ำ → res ซ้ำ
    seen.add(k); out.push(q);
  }
  return out;
}

// 0x8f40112 MARKET_QUICK_BUY "เติมวัตถุดิบ" (pcap 12_38_11) — ซื้อแล้วของลงคลังทันทีตามตำแหน่งที่ client ระบุ
// req: f5:0, f4[]{f5:1, f6:0, f1:item, f2{f1:col, f2:row}, f3:rotated}  ← 1 record ต่อ 1 ชิ้น
//      f1[]{f2:durability, f3:qty, f1:item, f4:maxUnitPrice}             ← เพดานราคา = ราคาถูกสุด ×1.1
// res: f2[]{f1{f1{item, instId, count}, f2{slot meta}}, f2:3}
function quickBuyPayload(buys, places) {
  return Wire.concat(
    Wire.integer(5, 0),
    ...places.map((p) => Wire.blob(4, Wire.concat(
      Wire.integer(5, 1), Wire.integer(6, 0), Wire.integer(1, p.item),
      Wire.blob(2, Wire.concat(Wire.integer(1, p.col), Wire.integer(2, p.row))),
      Wire.integer(3, p.rot ? 1 : 0)))),
    ...buys.map((b) => Wire.blob(1, Wire.concat(
      Wire.integer(2, b.dur || 0), Wire.integer(3, b.qty), Wire.integer(1, b.item), Wire.integer(4, b.maxPrice)))));
}

// error ใน payload: f1{f1:signedCode}
function rpcCode(buf) {
  const f1 = Wire.fields(buf).find((t) => t.number === 1 && t.wire === 2);
  if (!f1) return 0;
  try { return Number(BigInt.asIntN(64, Wire.number(Wire.fields(f1.bytes), 1, 0n))); } catch { return 0; }
}

// ค่าลงขายตลาด (f8) — จาก 10 รายการขายจริงใน pcap ทั้งหมด; ฐาน B = npc table f5 (tick สมุดราคา = ceil(B/50))
//   ราคา ≤ B: 3% ของ B ต่อชิ้น (ปัดขึ้นทั้งล็อต)        เช่น B=400 ×4 → 48, B=265 → 8, B=24 ×30 → 22
//   ราคา > B: B × (0.03 + a·e + b·e²), e = ราคา/B − 1  (a,b fit จาก 4 จุด: 24/595/1214/3886 ตรงทุกจุด)
// สูตรส่วนราคา > B เป็นค่าประมาณ — ผู้เรียกต้องลองค่าใกล้เคียง ±ไม่กี่หน่วยถ้าเซิร์ฟเวอร์ปฏิเสธ
function listingFee(base, price, qty) {
  if (!base) base = price;
  if (price <= base) return Math.max(1, Math.ceil(qty * base * 0.03 - 1e-9));
  const e = price / base - 1;
  return Math.max(1, Math.round(qty * base * (0.03 + 0.019557 * e + 0.012812 * e * e)));
}

// push 0x8f20037: f1 { f1: orderId }
// 0x8f20022: f5[] = {f1:item, f2:ts} — รายการอยากซื้อ (want list; ผู้ใช้ยืนยันไม่มีออเดอร์ค้างในเกม)
// item ในลิสต์นี้ขายไม่ได้ (-89120) จนกว่าจะถูกเอาออกจากรายการ
function decodeMyOrders(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 5 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    out.push({ item: Number(Wire.number(e, 1)), ts: Number(Wire.number(e, 2)) });
  }
  return out;
}

// 0x8f20033 — รายการขายของตัวเองบนตลาด (จาก pcap: f2[]{f2:price, f10:orderId, f11:item, f12:ts, f14:qty})
function decodeMySales(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const e = Wire.fields(f.bytes);
    out.push({ price: Number(Wire.number(e, 2)), orderId: Wire.number(e, 10),
      item: Number(Wire.number(e, 11)), ts: Number(Wire.number(e, 12)), qty: Number(Wire.number(e, 14, 1n)) });
  }
  return out;
}

function decodeOrderPush(buf) {
  const f1 = Wire.fields(buf).find((t) => t.number === 1 && t.wire === 2);
  return f1 ? Wire.number(Wire.fields(f1.bytes), 1) : 0n;
}

// push 0x8100001: f2[] each { f1:{ f1:{f1:itemType, f2:instanceId, f3:count}, f2:{container..} }, f2:op }
// op: 1=add (ของเข้าใหม่ — instId นี้ใช้ขายได้หลัง settle), 2=remove, 3=update (เช่น koen stack)
function decodePushItems(buf) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== 2 || f.wire !== 2) continue;
    const entry = Wire.fields(f.bytes);
    const e1 = entry.find((t) => t.number === 1 && t.wire === 2);
    if (!e1) continue;
    const e1f = Wire.fields(e1.bytes);
    const e2 = e1f.find((t) => t.number === 1 && t.wire === 2);
    if (!e2) continue;
    const idf = Wire.fields(e2.bytes);
    // slot meta f1.f2{f1:container, f2:slot, f5{col,row}} — ของแลก barter ลงกริดตัวละครพร้อมพิกัดทันที (ขายได้เลย ไม่ต้อง relogin)
    const slm = e1f.find((t) => t.number === 2 && t.wire === 2);
    const slf = slm ? Wire.fields(slm.bytes) : [];
    const f5b = slf.find((t) => t.number === 5 && t.wire === 2);
    const gf = f5b?.bytes.length ? Wire.fields(f5b.bytes) : [];
    out.push({
      item: Number(Wire.number(idf, 1)), instanceId: Wire.number(idf, 2),
      count: Number(Wire.number(idf, 3, 1n)),
      op: Number(entry.find((t) => t.number === 2)?.value ?? 0n),
      dur: Number(Wire.number(slf, 6, 0n)), maxDur: Number(Wire.number(slf, 7, 0n)), // durability จริงอยู่ใน slot meta f6/f7 (เกราะ 500/500, medkit 31/120) — อ่าน it.f7 ได้ 0 เสมอ
      container: Wire.number(slf, 1), slot: Number(Wire.number(slf, 2)),
      col: gf.length ? Number(Wire.number(gf, 1)) : undefined,
      row: gf.length ? Number(Wire.number(gf, 2)) : undefined,
    });
  }
  return out;
}

// gameplay login res: f4.f2[] each { f1:{f1:itemType, f2:instanceId, f3:count}, f2:{f1:container, f2:slot} }
function decodeInventory(buf) {
  const items = [];
  const f4 = Wire.fields(buf).find((t) => t.number === 4 && t.wire === 2);
  if (!f4) return items;
  for (const e of Wire.fields(f4.bytes)) {
    if (e.number !== 2 || e.wire !== 2) continue;
    const it = Wire.fields(e.bytes);
    const idm = it.find((t) => t.number === 1 && t.wire === 2);
    const slm = it.find((t) => t.number === 2 && t.wire === 2);
    if (!idm) continue;
    const idf = Wire.fields(idm.bytes);
    const slf = slm ? Wire.fields(slm.bytes) : [];
    // meta.f5{4B} = {f1:col, f2:row} — พิกัดกริดคลัง (จุดยึดมุมซ้ายบน; คลังกว้าง 8 คอลัมน์)
    const f5b = slf.find((t) => t.number === 5 && t.wire === 2);
    const gf = f5b?.bytes.length ? Wire.fields(f5b.bytes) : [];
    items.push({
      item: Number(Wire.number(idf, 1)), instanceId: Wire.number(idf, 2),
      count: Number(Wire.number(idf, 3, 1n)),
      container: Wire.number(slf, 1), slot: Number(Wire.number(slf, 2)),
      col: gf.length ? Number(Wire.number(gf, 1)) : undefined,
      row: gf.length ? Number(Wire.number(gf, 2)) : undefined,
      dur: Number(Wire.number(slf, 6, 0n)), maxDur: Number(Wire.number(slf, 7, 0n)), // durability จริงอยู่ใน slot meta f6/f7 (เกราะ 500/500, medkit 31/120) — อ่าน it.f7 ได้ 0 เสมอ
    });
  }
  return items;
}

function decodeGameplayReply(body) {
  if (body.length >= 40 && body[38] === 0xab && body[39] === 0xab) {
    const total = body.readInt32BE(0);
    const message = body.readInt32BE(4);
    const result = body.readInt32BE(8);
    const serial = body.readUInt16BE(24);
    if (total >= 0 && total === body.length - 40) {
      return { message, result, serial, payload: body.subarray(40) };
    }
    throw new Error('Invalid gameplay length');
  }
  throw new Error('Invalid gameplay header');
}

class GameConnection {
  constructor(game) {
    this.game = game;
    this.key = null;
    this.sequence = 1;
    this.serial = 2;
    this.requestCounter = 1;
    this.reader = new Wire.FrameReader();
    this.inbox = [];          // buffered decoded frames
    this.pushes = [];         // server pushes seen inside waitFor (serial=0)
    this.notify = null;
    this.pendingError = null;
    this.closed = false;
  }

  async connect() {
    const openid = this.game.openid;
    const token = this.game.token;
    if (!/^[0-9]{1,32}$/.test(openid) || String(token).length !== 40) {
      throw new Error('Unsupported account format');
    }
    this.sock = net.createConnection({ host: LOBBY_HOST, port: LOBBY_PORT, timeout: 15000 });
    await new Promise((res, rej) => {
      this.sock.once('connect', res);
      this.sock.once('error', rej);
      this.sock.once('timeout', () => rej(new Error('Lobby connect timeout')));
    });
    this.sock.setTimeout(0);
    this.sock.on('data', (d) => this.onData(d));
    this.sock.on('close', () => this.failAll(new Error('Lobby closed the session')));
    this.sock.on('error', (e) => this.failAll(e));

    // --- TGCP handshake (cmd 4097): extra carries openid block ---
    const oid = Wire.utf8(openid);
    const head = Buffer.alloc(17);
    head[0] = 2; head[1] = 3;
    head.writeUInt32BE(10000, 2);
    head.writeUInt32BE(101, 6);
    head.writeUInt16BE(131, 10);
    head[12] = 3;
    head.writeUInt32BE(oid.length + 1, 13);
    const extra = Wire.concat(head, oid, Buffer.alloc(1), Wire.hex('0000000000000000000003010000000000000000000000000000'));
    this.send(CMD.HANDSHAKE_REQ, Buffer.alloc(0), extra);
    const hs = await this.nextFrame(20000);
    if (hs.command !== CMD.HANDSHAKE_RES || hs.extra.length !== 27 || hs.extra[0] !== 2 || hs.extra[1] !== 16) {
      throw new Error('Unsupported TGCP handshake');
    }
    this.key = hs.extra.subarray(2, 18);
    if (hs.body.length > 0) Wire.decrypt(hs.body, this.key);

    // --- auth (cmd 8193): gameid + token blob ---
    const gid = Wire.utf8(String(29013));
    const tokenBlob = Wire.concat(Buffer.from([1]), (() => { const b = Buffer.alloc(2); b.writeUInt16BE(40); return b; })(), Wire.utf8(token), Buffer.alloc(19));
    const authHead = Buffer.alloc(4);
    authHead.writeUInt16BE(4117, 0);
    authHead.writeUInt16BE(gid.length, 2);
    const tbLen = Buffer.alloc(2); tbLen.writeUInt16BE(tokenBlob.length);
    this.send(CMD.AUTH_REQ, Wire.concat(authHead, gid, tbLen, tokenBlob, Buffer.alloc(2)), Buffer.alloc(0));
    const authRes = await this.nextFrame(20000);
    const ab = this.decryptBody(authRes);
    if (authRes.command !== CMD.AUTH_RES || ab.length < 8) throw new Error('TGCP authentication rejected');
    const s = ab.readUInt16BE(0); const b3 = ab.readUInt8(2); const n = ab.readInt32BE(3);
    if ((s & 0xffff) !== 131 || b3 !== 3 || n < 1 || n > 33 || n + 7 > ab.length || ab[n + 6] !== 0
      || ab.subarray(7, 6 + n).toString('ascii') !== openid) {
      throw new Error('Lobby account mismatch');
    }
    const done = await this.nextFrame(20000);
    this.decryptBody(done);
    if (done.command !== CMD.LOGIN_DONE) throw new Error('Incomplete TGCP login');

    // --- gameplay init ---
    await this.initializeGameplay(token, this.game.pf);
  }

  async initializeGameplay(token, pf) {
    this.sendGameplay(CMD.GAMEPLAY_LOGIN, gameplayLoginPayload(token, pf), 1, 0n, 0);
    const payload = await this.waitFor(CMD.GAMEPLAY_LOGIN, 1);
    if (payload.length === 0) throw new Error('Empty gameplay login');
    if (process.env.DUMP_LOGIN) { try { fs.writeFileSync(process.env.DUMP_LOGIN, payload); } catch {} }
    try { this.inventory = decodeInventory(payload); } catch {}
    try { // f4.f39 = stash meta {f2:จำนวนชิ้น, f3:max, f4:cols, f5:จำนวนช่อง} — ขนาดคลังจริง (400=8×50)
      const f4 = Wire.fields(payload).find((t) => t.number === 4 && t.wire === 2);
      const f39 = f4 && Wire.fields(f4.bytes).find((t) => t.number === 39 && t.wire === 2);
      if (f39) this.stashCells = Number(Wire.number(Wire.fields(f39.bytes), 5, 0n));
    } catch {}
    payload.fill(0);
    if (this.preLobbyDelayMs) await new Promise((r) => setTimeout(r, this.preLobbyDelayMs));
    try { await this.request(CMD.LOBBY_READY, Buffer.alloc(0), 60000); }
    catch (e) { if (e instanceof Error && e.message.includes('timeout')) throw new UserError('เข้า Lobby ได้ แต่ขั้นเริ่มต้นหลังล็อกอินยังไม่ได้รับคำตอบ'); throw e; }
    try { await this.request(CMD.ACTIVITY_CATALOG, Buffer.alloc(0), 60000); }
    catch (e) { this.catalogFailed = true; if (e instanceof Error && !e.message.includes('timeout')) throw e; }
  }

  onData(d) {
    if (this.debug) this.log?.(`[raw <- ${d.length}B] ${d.toString('hex').slice(0, 160)}`);
    let frames;
    try { frames = this.reader.push(d); } catch (e) { this.failAll(e); return; }
    for (const frame of frames) this.dispatch(frame);
  }

  dispatch(frame) {
    this.inbox.push(frame);
    const notify = this.notify;
    if (notify) { this.notify = null; notify(); }
  }

  failAll(err) {
    if (this.closed) return;
    this.closed = true;
    this.pendingError = err;
    const notify = this.notify;
    if (notify) { this.notify = null; notify(); }
  }

  decryptBody(frame) {
    if (frame.body.length === 0) return frame.body;
    return Wire.decrypt(frame.body, this.key);
  }

  nextFrame(timeoutMs) {
    if (this.inbox.length) return Promise.resolve(this.inbox.shift());
    if (this.pendingError) return Promise.reject(this.pendingError);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        this.notify = null;
        reject(new Error('Frame timeout'));
      }, timeoutMs);
      this.notify = () => {
        clearTimeout(t);
        this.notify = null;
        if (this.inbox.length) return resolve(this.inbox.shift());
        reject(this.pendingError || new Error('Lobby closed the session'));
      };
    });
  }

  send(command, body, extra) {
    const seq = this.sequence++;
    const encBody = body.length && this.key ? Wire.encrypt(body, this.key) : body;
    const frame = Wire.encodeFrame({ command, sequence: seq, flags: 0, extra, body: encBody });
    if (this.debug) this.log?.(`[raw -> ${frame.length}B] ${frame.toString('hex').slice(0, 160)}`);
    this.sock.write(frame);
  }

  sendGameplay(n, body, serial, l, reqCtr) {
    const h = Buffer.alloc(44);
    h.writeUInt32BE(this.sequence, 0);
    h.writeUInt32BE(body.length, 4);
    h.writeUInt32BE(n, 8);
    h.writeUInt16BE(serial, 28);
    h.writeBigUInt64BE(BigInt(l), 30);
    h.writeUInt32BE(reqCtr, 38);
    h.writeInt16BE(-21589, 42);
    this.send(CMD.GAMEPLAY, Wire.concat(h, body), Wire.hex('00000300'));
  }

  async waitFor(message, serial, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    let guard = 0;
    while (guard++ < 512 && Date.now() < deadline) {
      const frame = await this.nextFrame(deadline - Date.now());
      if (frame.command === CMD.SESSION_CLOSED) throw new Error('Lobby closed the session');
      const body = this.decryptBody(frame);
      if (frame.command === CMD.KEEPALIVE) continue;
      if (frame.command !== CMD.GAMEPLAY) throw new Error('Lobby stopped the session');
      let payload = body;
      if (frame.extra.length > 0 && frame.extra[0] === 1) payload = Wire.lz4(body);
      const reply = decodeGameplayReply(payload);
      if (this.debug) this.log?.(`[gp <-] msg=0x${reply.message.toString(16)} serial=${reply.serial} result=${reply.result} want=0x${message.toString(16)}/${serial & 0xffff} len=${payload.length}`);
      if (reply.serial === 0) this.pushes.push(reply);
      if (reply.message !== message || reply.serial !== (serial & 0xffff)) continue;
      if (reply.result === 0) return reply.payload;
      throw new RpcError(reply.result);
    }
    throw new Error('Gameplay response timeout');
  }

  async request(cmd, payload, timeoutMs = 60000) {
    const serial = this.serial++;
    const reqCtr = this.requestCounter++;
    this.sendGameplay(cmd, payload, serial, 8n, reqCtr);
    return this.waitFor(cmd, serial & 0xffff, timeoutMs);
  }

  close() {
    try { if (this.key && !this.closed) this.send(CMD.CLOSE_REQ, Buffer.alloc(4), Buffer.alloc(0)); } catch {}
    try { this.sock?.destroy(); } catch {}
    this.closed = true;
    if (this.key) this.key.fill(0);
  }
}

// --- checkin decode (ported from Checkin.java) ---
function businessError(body) {
  const inner = Wire.bytes(Wire.fields(body), 1);
  if (inner.length === 0) return 0n;
  return Wire.number(Wire.fields(inner), 1, 0n);
}

function decodeItems(buf, fieldNo) {
  const out = [];
  for (const f of Wire.fields(buf)) {
    if (f.number !== fieldNo || f.wire !== 2) continue;
    const sub = Wire.fields(f.bytes);
    const id = Wire.number(sub, 1, -1n);
    const count = Wire.number(sub, 2, -1n);
    if (id <= 0n || count <= 0n) throw new Error('Invalid reward item');
    out.push({ id: Number(id), count: Number(count) });
  }
  return out;
}

function decodeCheckin(body) {
  const f = Wire.fields(body);
  const bizErr = BigInt.asIntN(64, businessError(body));
  if (bizErr !== 0n) { const e = new UserError(`เช็คอินตอบรหัส ${bizErr}`); e.code = Number(bizErr); throw e; }
  const days = [];
  for (const fld of f) if (fld.number === 2 && fld.wire === 2) days.push(decodeItems(fld.bytes, 1));
  const loginDays = Number(Wire.number(f, 4, 0n));
  const claimMarker = Wire.number(f, 3, 0n);
  if (days.length === 0 || days.length > 64 || days.some((d) => d.length === 0)) {
    throw new UserError('อ่านรายการเช็คอินไม่ครบ');
  }
  return { days, loginDays, claimMarker };
}

function decodeEntryReceipt(body) {
  const code = BigInt.asIntN(64, businessError(body));
  const items = code === 0n ? decodeItems(body, 2) : [];
  return { code: Number(code), items };
}

// --- Arena client ---
export class ArenaClient {
  constructor(config = DEFAULT_CONFIG, log = console.log) {
    this.config = config;
    this.log = log;
    this.connection = null;
  }

  async accountLogin(email, password, captcha) {
    const body = JSON.stringify({
      device_info: {}, extra_json: Wire.md5(''), account: email, account_type: 1,
      password: Wire.md5(password), phone_area_code: '', support_captcha: 1,
      machine_check_type: 3, tencent_response: captcha ? JSON.stringify(captcha) : '',
    });
    const q = qs([
      ['account_plat_type', '131'], ['app_id', this.config.ACCOUNT_APP_ID],
      ['lang_type', 'en'], ['os', '1'], ['sdk_version', SDK_VERSION], ['seq', uuid32()],
    ]);
    const path = '/account/login';
    const sig = Wire.md5(`${path}?${q}${body}${this.config.ACCOUNT_SDK_KEY}`);
    const { json } = await httpsPost(`https://li-sg.intlgame.com${path}?${q}&sig=${sig}`, body);
    return json;
  }

  async gameRequest(name, obj) {
    const body = JSON.stringify(obj);
    const q = qs([
      ['channelid', '131'], ['gameid', this.config.GAME_ID], ['lang_type', 'en'],
      ['os', '1'], ['sdk_version', SDK_VERSION], ['seq', uuid32()],
      ['ts', String(Math.floor(Date.now() / 1000))],
    ]);
    const path = `/v2/auth/${name}`;
    const sig = Wire.md5(`${path}?${q}${body}${this.config.SDK_KEY}`);
    const { json } = await httpsPost(`https://sg.intlgame.com${path}?${q}&sig=${sig}`, body);
    return json;
  }

  async gameLogin(acc, email) {
    const uid = acc.uid ?? '', token = acc.token ?? '';
    return this.gameRequest('login', {
      channel_info: {
        openid: uid, token, account_type: 1, account: email, phone_area_code: '',
        account_plat_type: 131, lang_type: 'en', is_login: !!acc.is_login,
        account_uid: uid, account_token: token,
      },
      device_info: {}, channel_dis: '00000000', login_extra_info: '{}', lang_type: 'en',
    });
  }

  async logout(game) {
    const res = await this.gameRequest('logout', {
      token: game.token, openid: game.openid,
      channel_info: game.channel_info ? JSON.stringify(game.channel_info) : '',
      device_info: {}, channel_dis: '00000000',
    });
    return res.ret === 0;
  }

  async openLobby(game) {
    this.game = game;
    this.connection = new GameConnection(game);
    this.connection.debug = this.debug;
    this.connection.log = this.log;
    // mirror pushes ไป buffer ระดับ client — reconnect เปลี่ยน connection แต่ pushes ไม่หาย
    this.allPushes = this.allPushes || [];
    const clientBuf = this.allPushes;
    const rawPush = this.connection.pushes.push.bind(this.connection.pushes);
    this.connection.pushes.push = (...xs) => { clientBuf.push(...xs); return rawPush(...xs); };
    await this.connection.connect();
  }

  async reconnectLobby() {
    try { this.connection?.close(); } catch {}
    this.log?.('[lobby] กำลังเชื่อมต่อเกมใหม่…');
    await this.openLobby(this.game);
  }

  // like Java readStatus/reconnectLobby: retry request once on a fresh connection
  async requestWithReconnect(cmd, payload) {
    try { return await this.connection.request(cmd, payload); }
    catch (e) {
      if (!(e instanceof Error) || !/timeout|closed|stopped/i.test(e.message)) throw e;
      await this.reconnectLobby();
      return this.connection.request(cmd, payload);
    }
  }

  // ตารางราคา NPC — ดึงครั้งเดียวต่อ session แล้ว cache (4663 items)
  async npcPriceTable() {
    if (this._npcTable) return this._npcTable;
    this._npcTable = decodeNpcPriceTable(
      await this.requestWithReconnect(CMD.NPC_PRICE_TABLE, Wire.integer(1, 1)));
    return this._npcTable;
  }

  async run(email, password, captcha = null, opts = {}) {
    const r = { claimed: [], entryRewards: [], error: '' };
    // กดหยุดจาก dashboard → throw ออกจาก loop ใดก็ได้ทันที
    const stop = () => {
      if (opts.stopCheck?.()) { const e = new Error('หยุดตามคำสั่ง'); e.stopped = true; throw e; }
    };
    try {
      this.log(`[login] ${email}`);
      let acc = null;
      for (let i = 0; i < 2 && !acc; i++) { // HTTP timeout พรืดพราดบ่อย → ลองซ้ำครั้งเดียวก่อนฟ้อง fail
        try { acc = await this.accountLogin(email, password, captcha); }
        catch (e) {
          if (i || !/timeout/i.test(e?.message || '')) throw e;
          this.log('[login] HTTP timeout — ลองอีกครั้งใน 3 วิ');
          await new Promise((r2) => setTimeout(r2, 3000));
        }
      }
      if (acc.ret === 1005 && !captcha && opts.captcha !== false) {
        this.log('[captcha] server ขอ — เปิด browser ให้กด…');
        const cap = await solveCaptcha();
        acc = await this.accountLogin(email, password, cap);
      }
      if (acc.ret !== 0) throw new UserError(`account login ret=${acc.ret} ${JSON.stringify(acc).slice(0, 200)}`);
      if (!acc.token || !acc.uid) throw new UserError(`login response missing token/uid: ${JSON.stringify(acc).slice(0, 200)}`);
      r.accountAuthenticated = true;

      const game = await this.gameLogin(acc, email);
      if (game.ret !== 0) throw new UserError(`game login ret=${game.ret} ${JSON.stringify(game).slice(0, 200)}`);
      r.gameAuthenticated = true;
      try { fs.writeFileSync('bot/last-game.json', JSON.stringify(game)); } catch {}

      this.log('[lobby] connecting…');
      for (let attempt = 0; attempt < 3; attempt++) {
        try { await this.openLobby(game); break; }
        catch (e) {
          if (attempt === 2) throw e;
          this.log(`[lobby] attempt ${attempt + 1} failed (${e.message}) — reconnecting…`);
        }
      }
      r.loggedIn = true;
      this.log('[lobby] in');

      if (opts.checkin !== false) {
        // entry reward
        try {
          const rec = decodeEntryReceipt(await this.requestWithReconnect(CMD.ENTRY_REWARD_CLAIM, Buffer.alloc(0)));
          r.entryCode = rec.code; r.entryRewards = rec.items;
          this.log(`[entry] code=${rec.code} items=${rec.items.length}`);
        } catch (e) { this.log(`[entry] ${e.message}`); }

        // checkin status -> claim each available day
        let before;
        try {
          before = decodeCheckin(await this.requestWithReconnect(CMD.CHECKIN_STATUS, Buffer.alloc(0)));
        } catch (e) {
          if (e instanceof UserError && e.code === -89321) {
            this.log('[checkin] เช็คอินไปแล้ววันนี้ (reward unavailable)');
            r.dailyComplete = true;
          } else throw e;
        }
        r.before = before;
        if (before) {
        const candidates = [...Array(Math.min(before.loginDays, before.days.length)).keys()];
        for (const day of candidates) {
          stop();
          try {
            const res = await this.connection.request(CMD.CHECKIN_CLAIM, Wire.integer(1, day));
            const code = BigInt.asIntN(64, businessError(res));
            if (code === 0n) {
              const items = decodeItems(res, 2);
              r.claimed.push({ day, items });
              this.log(`[checkin] day ${day}: +${items.length} items`);
            } else {
              this.log(`[checkin] day ${day}: rejected code=${code}`);
            }
          } catch (e) { this.log(`[checkin] day ${day}: ${e.message}`); }
        }
        const after = decodeCheckin(await this.requestWithReconnect(CMD.CHECKIN_STATUS, Buffer.alloc(0)));
        r.after = after;
        }
      }

      // ── คลัง: คำนวณช่องว่าง + เคลียร์ที่ (bot/stash.mjs — pcap 12_38_11) ──
      // เกมจริง: รับเมล/เติมวัตถุดิบ/แลก ล้มเหลวเมื่อคลังเต็ม → ต้องขายของออกให้มีที่ก่อน
      const pushBuf = () => this.allPushes || this.connection.pushes;
      let itemGroup = new Map(), itemName = new Map();
      try {
        const itj = JSON.parse(fs.readFileSync('bot/items.json', 'utf8')).filter((i) => i?.id);
        try { itj.push(...JSON.parse(fs.readFileSync('bot/item-names-extra.json', 'utf8'))); } catch {}
        itemGroup = new Map(itj.map((i) => [i.id, i.group]));
        itemName = new Map(itj.map((i) => [i.id, i.nameTh || i.name]));
      } catch {}
      const itemLabel = (id) => { const n = itemName.get(id); return n ? `${id} ${n}` : String(id); };
      const LIQ_GROUPS = new Set(['sundries', 'bullet', 'drug', 'bomb', 'food', 'drink']);
      const LIQ_PREFIX = new Set([104, 202, 401, 404, 408]); // id ไม่รู้จัก → ขายทิ้งได้เฉพาะหมวดของใช้/กระสุน/ยา
      let stash = null, stashMark = 0, npcTab = null;
      const protectItems = new Set(); // วัตถุดิบของดีลที่กำลังทำ — ห้ามขายทิ้ง
      const unsellable = new Set();   // instId ที่ NPC ไม่รับซื้อ
      // ผูกมัด/ล็อกเป็นคุณสมบัติระดับ "ชิ้น" (instId) ไม่ใช่ชนิด — ชนิดเดียวกันมีทั้งชิ้นผูก
      // (ซื้อจากตลาด/รางวัลภารกิจ) และไม่ผูก (แลกจากดิค วินสัน = ขายตลาดได้เสมอ)
      // → จด instId ที่ตลาดปฏิเสธลง no-market-inst.json เท่านั้น ห้ามจดชนิด
      const noMktIds = new Set(); // legacy: เว้นว่างเสมอ — เคยจด item-type ลง no-market.json ผิดกฎเกม
      const saveNoMkt = () => {}; // legacy no-op
      const noMktInst = new Set(); // instId ที่ตลาดไม่รับ (ผูก -81204/-89113 / ล็อก -89120) — persist
      const noMktInstFile = 'bot/no-market-inst.json';
      try { for (const id of JSON.parse(fs.readFileSync(noMktInstFile, 'utf8'))) noMktInst.add(String(id)); } catch {}
      const saveNoMktInst = () => { try { fs.writeFileSync(noMktInstFile, JSON.stringify([...noMktInst])); } catch {} };
      const mktSkip = new Set(); // instId ที่ลองลงตลาดแล้วล้มในรอบนี้ (ทุก code) — ไม่เลือกมาเคลียร์ที่ซ้ำจนจบ batch
      // ชนิดที่ของแลกจากสายข่าวเคยโดนตลาดปฏิเสธ (ผูก -81204/-89113) → ประเมินดีลต่อไปด้วยราคา NPC
      // แชร์กันทุกบัญชี — "ผูก" เป็นคุณสมบัติของดีลไม่ใช่บัญชี (พิสูจน์แล้ว: บัญชีเดียวกันดีลหนึ่งผูก อีกดีลขายได้)
      const rewardNoMktFile = 'bot/no-market-reward.json';
      let rewardNoMktAll = [];
      try { rewardNoMktAll = JSON.parse(fs.readFileSync(rewardNoMktFile, 'utf8')); } catch {}
      if (!Array.isArray(rewardNoMktAll)) rewardNoMktAll = Object.values(rewardNoMktAll).flat(); // รูปแบบเก่าแยกต่อบัญชี → รวม
      const rewardNoMkt = new Set(rewardNoMktAll);
      const saveRewardNoMkt = () => { try { fs.writeFileSync(rewardNoMktFile, JSON.stringify([...rewardNoMkt])); } catch {} };
      const rewardOkFile = 'bot/market-ok-reward.json';
      let rewardOkAll = [];
      try { rewardOkAll = JSON.parse(fs.readFileSync(rewardOkFile, 'utf8')); } catch {}
      const rewardOk = new Set(Array.isArray(rewardOkAll) ? rewardOkAll : []); // ชนิดของแลกที่เคยขายตลาดสำเร็จ — เก็บไว้แก้ rewardNoMkt เท่านั้น ไม่ได้ใช้กรองดีล
      const saveRewardOk = () => { try { fs.writeFileSync(rewardOkFile, JSON.stringify([...rewardOk])); } catch {} };
      // shopId ที่สิทธิ์แลกหมดแล้ว (-80600) — จำข้ามรอบต่อวัน ไม่เสียเงินซื้อวัตถุดิบก่อนรู้ว่าแลกไม่ได้
      const barterDoneFile = 'bot/barter-done.json';
      let barterDoneAll = {};
      try { barterDoneAll = JSON.parse(fs.readFileSync(barterDoneFile, 'utf8')); } catch {}
      const today = new Date().toISOString().slice(0, 10);
      const barterDoneKey = email + ':' + today;
      const barterDone = new Set(barterDoneAll[barterDoneKey] || []);
      const saveBarterDone = () => {
        barterDoneAll = Object.fromEntries(Object.entries(barterDoneAll).filter(([k]) => k.endsWith(today))); // เคลียร์คีย์วันเก่า
        barterDoneAll[barterDoneKey] = [...barterDone];
        try { fs.writeFileSync(barterDoneFile, JSON.stringify(barterDoneAll)); } catch {}
      };
      const liqSold = [];             // ของที่ขาย NPC เพื่อเปิดที่ (รายงานใน dashboard)
      const stashRows = () => {
        const buf = pushBuf();
        for (let i = buf.length - 1; i >= 0; i--) {
          if (buf[i].message !== 0x8100001) continue;
          try {
            const f27 = Wire.fields(buf[i].payload).find((t) => t.number === 27 && t.wire === 2);
            const cells = f27 ? Number(Wire.number(Wire.fields(f27.bytes), 5, 0n)) : 0;
            if (cells >= STASH_W) return Math.floor(cells / STASH_W); // f27.f5 = จำนวนช่องทั้งคลัง (400 = 8×50)
          } catch {}
        }
        return Math.floor((this.stashCells || 0) / STASH_W); // fallback: f4.f39.f5 จาก login — แก้แถวล่างคลังหายไป (เคย fallback maxRow)
      };
      const syncStash = () => {
        if (!stash) {
          stash = new Stash((this.connection?.inventory || []).filter((x) => x.instanceId > 0n), { rows: stashRows(), groupOf: (id) => itemGroup.get(id) });
          stashMark = 0;
        }
        const buf = pushBuf();
        for (; stashMark < buf.length; stashMark++) {
          if (buf[stashMark].message !== 0x8100001) continue;
          try { stash.applyPushes(decodePushItems(buf[stashMark].payload)); } catch {}
        }
        const rows = stashRows();
        if (rows && rows !== stash.rows) { stash.rows = rows; stash.dirty = true; }
        for (const k of badCells) { const [x, y] = k.split(',').map(Number); if (!stash.reserved.has('bad:' + k)) stash.reserve('bad:' + k, x, y, 1, 1); } // ช่องที่เซิร์ฟเวอร์เคยปฏิเสธ — ถือว่าไม่ว่าง
        return stash;
      };
      const money = () => [...syncStash().live.values()].filter((x) => x.item === MARKET_KIND).reduce((s, x) => s + x.count, 0);
      // รายการอยากซื้อ (0x8f20022) — item ที่ปักหมุด "ต้องการ" ไว้ server ล็อกขายไม่ได้ทั้งตลาดและ NPC (-89120)
      // ต้องดึงก่อนรับเมล/เคลียร์ที่ ไม่งั้นแผนขายจะเลือกของที่ล็อกอยู่
      let pendingItems = new Set();
      const heldInst = new Set(); // instId ของค้างขาย (เติมจาก pend ในบล็อก contacts ด้านล่าง) — ประกาศตรงนี้เพราะ liqValue ใช้
      try {
        pendingItems = new Set(decodeMyOrders(await this.requestWithReconnect(0x8f20022, Buffer.alloc(0)))
          .map((o) => o.item));
        if (pendingItems.size) this.log(`[market] รายการอยากซื้อ ${pendingItems.size} item — ขายไม่ได้จนกว่าจะเอาออกจากลิสต์`);
      } catch {}
      const liqValue = (it) => {
        if (it.item === MARKET_KIND || it.item === 403050005 || protectItems.has(it.item) || pendingItems.has(it.item) || unsellable.has(String(it.instanceId)) || heldInst.has(String(it.instanceId))) return null;
        // ตารางราคาสายข่าวเป็นตัวตัดสิน — มีราคารับซื้อ = ขายได้ (ชิ้นส่วนปืน/เกราะก็ขายสายข่าวได้)
        const v = vendorUnitPrice(npcTab, it.item) * it.count;
        if (v > 0) return v;
        const g = itemGroup.get(it.item); // npcTab ไม่มีราคา → fallback เดาเฉพาะหมวดของใช้/กระสุน/ยา
        if (g ? !LIQ_GROUPS.has(g) : !LIQ_PREFIX.has(Math.floor(it.item / 1e6))) return null;
        return 1; // ขายน่าจะได้แต่ไม่รู้ราคา → ให้ค่าต่ำไว้ก่อน
      };
      // ของขวางสำหรับแผน "ลงตลาด" — ได้ทุกหมวดที่ตลาดรับ (เกราะ/ปืน/ชิ้นส่วนด้วย) ยกเว้นยา ของล็อก ของผูก ของที่เคยโดนปฏิเสธ
      const mktValue = (it) => {
        if (it.item === MARKET_KIND || it.item === 403050005 || protectItems.has(it.item) || pendingItems.has(it.item) || unsellable.has(String(it.instanceId)) || noMktInst.has(String(it.instanceId)) || mktSkip.has(String(it.instanceId)) || noMktIds.has(it.item)) return null;
        return vendorUnitPrice(npcTab, it.item) * it.count || 1;
      };
      // เคลียร์ที่ด้วยการลงขายตลาด — ของถูกหักออกจากคลังทันที (เงินมาทางเมลทีหลัง) จึงได้ช่องว่างจริง
      // ต่างจากขาย NPC ที่เซิร์ฟเวอร์เอากองเงินใหม่มาวางทับช่องที่เพิ่งว่าง (ของ 1 ช่อง = ได้ที่เพิ่ม 0)
      // คืน มูลค่าขายโดยประมาณ (>0 = ลงสำเร็จ) หรือ 0 = ลงไม่ได้ → caller ขาย NPC ต่อ
      // its = 1 instId หรือหลาย instId ของชนิด+dur เดียวกัน → ลิสติ้งเดียว
      const liqViaMarket = async (its) => {
        if (!Array.isArray(its)) its = [its];
        const it = its[0];
        const total = its.reduce((s, x) => s + x.count, 0);
        const is202 = Math.floor(it.item / 1e6) === 202;
        if (is202 && it.count <= 10) return { paid: 0, err: 'กระสุน ≤10 นัด — ตลาดไม่รับ (ขั้นต่ำ 10+)', lock: true }; // กฎเกม: กระสุนต้องมากกว่า 10 นัด
        let px = 0, tick = 0;
        try {
          const bookBuf = await this.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(it.item, 0));
          const levels = decodeOrderBook(bookBuf).filter((l) => l.item === it.item).sort((a, b) => a.price - b.price);
          tick = Number(Wire.number(Wire.fields(bookBuf), 6, 0n));
          if (levels.length) px = Math.max(1, levels[0].price - (opts.sellUnder ?? 1));
        } catch (e) { if (e.stopped) throw e; return { paid: 0, err: 'ดูราคา: ' + e.message }; }
        const npc = npcTab?.get(it.item) || {};
        if (!px) px = npc.mid || npc.ref || (npc.vendor || 0) * 5; // ไม่มีราคาสด → ลงสูงไว้ก่อน อย่างน้อยได้ช่องว่าง
        if (!px) return { paid: 0, err: 'ไม่มีราคาอ้างอิง' };
        let base = npc.vendor || 0;
        if (tick && Math.ceil(base / 50) !== tick) base = tick * 50 - 25;
        let lastErr = '', lastCode = 0, fee = 0;
        const isStack = its.length === 1 && (it.count > 1 || is202); // กระสุน/กอง stack ใช้ SELL_STACK — หลาย instId → MARKET_SELL ลิสติ้งเดียว
        for (let cut = 0; cut < 3; cut++) { // -89122 = ราคาเกินเพดาน → ลดราคาครึ่งหนึ่งแล้วลองใหม่
          const fee0 = listingFee(base, px, total);
          // รูปแบบ payload ของ SELL_STACK (pcap s=151: กองบนกริดต้องส่ง f5 พิกัด col/row — ไม่ส่งโดน -80001)
          const pos = it.col !== undefined ? { c: it.col, r: it.row } : undefined;
          const stackPl = (p) => marketSellStackPayload(it.instanceId, it.item, it.count, px, it.count, 1, it.dur || 0, 0, fee, p);
          fee = fee0;
          for (const dlt of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
            fee = Math.max(1, fee0 + dlt);
            try {
              checkSellRes(isStack
                ? await this.requestWithReconnect(CMD.MARKET_SELL_STACK, stackPl(pos))
                : await this.requestWithReconnect(CMD.MARKET_SELL, marketSellPayload(its.map((x) => ({ instanceId: x.instanceId, count: x.count })), it.item, px, it.dur || 0, 0, fee)));
              if (isStack || its.length > 1) this.log(`[stash] ลงตลาด ${itemLabel(it.item)}×${total} @${px} สำเร็จ (${its.length} inst${pos ? `, f5 พิกัด ${pos.c},${pos.r}` : ''})`);
              if (noMktIds.delete(it.item)) { saveNoMkt(); this.log(`[stash] ${itemLabel(it.item)} ขายได้จริง — ลบออกจาก blacklist ตลาด`); } // blacklist พลาด → แก้ตัวเอง
              return { paid: px * total, err: '' };
            } catch (e) {
              if (e.stopped) throw e;
              lastErr = e.message; lastCode = Number(e.code);
              if (lastCode === -81206) mktFull = true;
              if (lastCode !== -80001) break; // ลงไม่ได้ (-81204 ของผูก / ช่องขายเต็ม -81206 / -89120 ล็อก / -89122 ราคาเกินเพดาน) → ขาย NPC ต่อ
            }
          }
          // -80001 ทุก fee → พิกัดโมเดลอาจคลาด — ลองครั้งสุดท้ายแบบไม่ส่ง f5
          if (isStack && lastCode === -80001 && pos) {
            try {
              checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL_STACK, stackPl(undefined)));
              this.log(`[stash] ลงตลาด ${itemLabel(it.item)}×${it.count} @${px} สำเร็จ (ไม่มี f5)`);
              if (noMktIds.delete(it.item)) { saveNoMkt(); this.log(`[stash] ${itemLabel(it.item)} ขายได้จริง — ลบออกจาก blacklist ตลาด`); }
              return { paid: px * it.count, err: '' };
            } catch (e) { if (e.stopped) throw e; lastErr = e.message; lastCode = Number(e.code); }
          }
          if (lastCode === -80001) break; // พารามิเตอร์ไม่ตรง (ไม่ใช่ล็อกสิทธิ์ — เกมขายได้ทุกอย่างตั้งแต่ lv3) → ไม่จด blacklist
          if (lastCode === -81204 || lastCode === -89113 || lastCode === -89120 || lastCode === -89101) break; // ชิ้นนี้ผูก/ล็อก/สภาพไม่ขายได้ — caller จด instId ไม่ลองซ้ำ
          if (lastCode !== -89122) break;
          px = Math.max(1, Math.floor(px * 0.5)); // ราคาเกินเพดาน → หารสอง
          this.log(`[stash] ${itemLabel(it.item)} ราคาเกินเพดาน → ลอง @${px}`);
        }
        // lock = ชิ้นนี้ลงตลาดไม่ได้ถาวร (ผูก/ล็อก/กระสุนเศษ/สภาพไม่ขายได้ -89101) → จด instId; -80001 = พารามิเตอร์ผิด → ไม่จด
        // -89122 หารสอง 3 รอบยังไม่ผ่าน = ไม่ใช่ปัญหาเพดานแล้ว → ถือว่าชิ้นนี้ขายไม่ได้
        const lock = lastCode === -81204 || lastCode === -89113 || lastCode === -89120 || lastCode === -89101 || lastCode === -89122;
        return { paid: 0, err: `@${px} fee${fee}: ${lastErr}`, lock };
      };
      const badCells = new Set(); // พิกัดที่เซิร์ฟเวอร์ปฏิเสธ (-80061) — ช่องว่างปลอมของโมเดล ไม่ส่งซ้ำ
      let mktFull = false; // -81206 = ลิสติ้งตลาดเต็ม (~8 รายการ/บัญชี) — เมื่อเจอข้ามแผนลงตลาดไปเลย ไม่เสียเวลายิงซ้ำ
      // หาที่ว่าง w×h — แผน A: ลงขายของขวางบนตลาด (ออกจากคลังทันที ได้ที่จริงแม้ของ 1 ช่อง)
      // แผน B (ตลาดไม่รับ/ไม่มีแผน): ขาย NPC เฉพาะชุดที่จำลองแล้วได้ที่จริง → คืน {c,r} หรือ null
      const ensureBlock = async (w, h, why, cap) => {
        if (!npcTab) npcTab = await this.npcPriceTable().catch(() => new Map());
        const tag = `${w}×${h} (${why})`;
        let repackTried = false;
        for (let attempt = 0; attempt < 6; attempt++) {
          const st = syncStash();
          const free = st.findBlock(w, h);
          if (free) return free;
          // ── แผน 0: จัดคลังใหม่ (0x800001f) — ย้ายเฉพาะชิ้นที่บัง ไม่เสียของเลย ──
          // (ทดสอบจริง: server รับ partial layout = เฉพาะ record ชิ้นที่ย้าย; ส่งทั้งกระดาน → -80052)
          // ของผูกตลาด (noMktInst) ขายไม่ได้ทั้งตลาด/NPC แต่ย้ายได้ → อย่าล็อก: มันคือตัวกินที่ถาวร ขยับออกเป็นทางเดียว
          if (!repackTried) {
            repackTried = true;
            const locked = new Set(heldInst);
            for (const it of st.live.values()) if (pendingItems.has(it.item) || protectItems.has(it.item)) locked.add(String(it.instanceId));
            const sellable = (it) => !st.parents.has(String(it.instanceId)) && (mktValue(it) !== null || liqValue(it) !== null); // ชิ้นขยับไม่ได้แต่ขายออกได้ → แผนผสม ย้ายเท่าที่ย้ายได้ เหลือขายเฉพาะชิ้นติด
            const pk = st.repackPlan(w, h, locked, sellable);
            if (pk) {
              try {
                if (pk.moves.length) {
                  const res = await this.requestWithReconnect(CMD.STASH_ARRANGE, stashArrangePayload(pk.moves, []));
                  if (res?.length) { // {f1:{f1:code}} = มีชิ้นย้ายไม่ได้ — ไม่ applyLayout เดา ให้ INV_PUSH(op3) บอกตำแหน่งจริง
                    const f1 = Wire.fields(res).find((t) => t.number === 1 && t.wire === 2);
                    const code = f1 ? Number(BigInt.asIntN(64, Wire.number(Wire.fields(f1.bytes), 1))) : 0;
                    this.log(`[stash] จัดคลังตอบ code ${code}`);
                  } else st.applyLayout(pk.moves); // res ว่าง = สำเร็จ — ใช้ตำแหน่งที่วางไว้เลย (push จะยืนยันอีกที)
                  await new Promise((s) => setTimeout(s, 400)); // รอ INV_PUSH ตำแหน่งใหม่
                  const st2 = syncStash();
                  const pos = st2.findBlock(w, h);
                  if (pos) { this.log(`[stash] จัดคลังเปิดที่ ${tag} แถว ${pos.r} คอลัมน์ ${pos.c} — ย้าย ${pk.moves.length} ชิ้น ไม่ต้องขาย`); return pos; }
                }
                if (pk.stuck.length) this.log(`[stash] จัดคลัง: ย้ายออก ${pk.moves.length} ชิ้น — เหลือขายแค่ ${pk.stuck.length} ชิ้นที่ขยับไม่ได้`);
                else this.log(`[stash] ย้าย ${pk.moves.length} ชิ้นแล้วยังไม่ได้ที่ ${tag} — เคลียร์ขายต่อ`);
              } catch (e) {
                if (e.stopped) throw e;
                this.log(`[stash] จัดคลังไม่สำเร็จ: ${e.message} — เคลียร์ขายต่อ`);
              }
            } else this.log(`[stash] จัดคลังไม่ได้ — คลังแน่นและของที่ขวางย้าย/ขายไม่ได้ → เคลียร์ขาย`);
          }
          // ── แผน A: ตลาด ──
          const mPlan = mktFull ? null : st.planFreeSimple(w, h, mktValue);
          if (mPlan) {
            let mN = 0, mGot = 0, failed = 0;
            const groups = new Map(); // ชนิด+dur=0 เดียวกัน → ลิสติ้งเดียว; มีทนทาน/stack → กลุ่มตัวเอง (รวม dur โดน -81204)
            for (const it of mPlan.sell) {
              const k = (it.count > 1 || Math.floor(it.item / 1e6) === 202 || (it.dur || 0) > 0) ? `s${it.instanceId}` : `${it.item}:0`;
              if (!groups.has(k)) groups.set(k, []);
              groups.get(k).push(it);
            }
            // รวมชิ้น dur=0 ชนิดเดียวกันที่กระจายที่อื่นในคลังเข้าลิสติ้งเดียวกัน — ของถูกเคลียร์ที่อยู่แล้ว
            // ยุบหลายลิสติ้ง ×1 → 1 ลิสติ้ง ×N (ประหยัดช่องตลาด 8 ช่อง + fee) — ของมีทนทานรวมไม่ได้ (server -81204)
            for (const [k, g] of groups) {
              if (k[0] === 's') continue;
              const itemId = Number(k.split(':')[0]);
              for (const it of st.live.values()) {
                if (g.length >= 10) break;
                if (it.item !== itemId || (it.dur || 0) > 0 || it.count > 1 || st.parents.has(String(it.instanceId))) continue;
                if (g.some((x) => String(x.instanceId) === String(it.instanceId))) continue;
                if (mktValue(it) === null) continue; // ล็อก/ผูก/อยากซื้อ/เคยโดนปฏิเสธ → ขายไม่ได้
                g.push(it);
              }
            }
            for (const g of groups.values()) {
              stop();
              const it = g[0], total = g.reduce((s, x) => s + x.count, 0);
              let r2 = { paid: 0, err: '' };
              try { r2 = await liqViaMarket(g); } catch (e) { if (e.stopped) throw e; r2.err = e.message; }
              let sub = [g];
              if (!r2.paid && g.length > 1 && r2.lock) sub = g.map((x) => [x]); // กลุ่มโดนปฏิเสธ (อาจมีชิ้นผูกปน) → แยกทีละชิ้น
              for (const gg of sub) {
                const it2 = gg[0], t2 = gg.reduce((s, x) => s + x.count, 0);
                if (gg !== g) { stop(); try { r2 = await liqViaMarket(gg); } catch (e) { if (e.stopped) throw e; r2 = { paid: 0, err: e.message }; } }
                if (r2.paid > 0) {
                  for (const x of gg) st.remove(x.instanceId);
                  mN += gg.length; mGot += r2.paid;
                  liqSold.push({ item: it2.item, value: r2.paid, qty: t2, via: 'market', liq: true, cost: vendorUnitPrice(npcTab, it2.item) * t2 });
                } else {
                  for (const x of gg) mktSkip.add(String(x.instanceId));
                  if (r2.lock) { for (const x of gg) noMktInst.add(String(x.instanceId)); saveNoMktInst(); }
                  failed++; this.log(`[stash] ตลาดไม่รับ ${itemLabel(it2.item)}×${t2}: ${r2.err || '—'}`);
                }
              }
            }
            if (mN) this.log(`[stash] เคลียร์ที่ ${tag}: ลงตลาด ${mN} ชิ้น ~+${mGot} koen`);
            if (!failed) continue; // ขายครบ → รอบถัดไป findBlock น่าจะเจอ
            continue; // บางชิ้นตลาดไม่รับ → รอบถัดไปแผนจะเลือกที่อื่น/ชุดอื่น
          }
          // ── แผน B: NPC (ต้องขายของหลายช่อง — ขาย 1 ช่องได้กองเงิน 1 ช่องกลับมา) ──
          const plan = st.planFree(w, h, liqValue);
          if (!plan) { this.log(`[stash] คลังเต็มจริง: หาที่ ${tag} ไม่ได้ — ไม่มีของที่ลงตลาด/ขาย NPC แล้วเปิดที่ได้`); return null; }
          const liqCap = cap ?? opts.contacts?.maxLiqValue ?? 5000;
          if (plan.cost > liqCap) { this.log(`[stash] หาที่ ${tag}: ต้องขายของมูลค่า ~${plan.cost} koen เกินเพดาน ${liqCap} — ข้าม`); return null; }
          let got = 0, n = 0;
          const npcGroups = new Map(); // ชนิดเดียวกัน → ยิง call เดียว (ประหยัด RPC + ลด log ซ้ำ)
          for (const it of plan.sell) {
            const k = String(it.item);
            if (!npcGroups.has(k)) npcGroups.set(k, []);
            npcGroups.get(k).push(it);
          }
          for (const g of npcGroups.values()) {
            stop();
            const it = g[0], total = g.reduce((s, x) => s + x.count, 0);
            const unit = vendorUnitPrice(npcTab, it.item);
            const expected = unit * total;
            let paid = 0, errN = '', recs = null;
            for (const ch of [2, 1, 3, 4, 5, 6]) { // ช่อง 2 ไม่รับ → ลองสายข่าวช่องอื่น (แต่ละคนรับของคนละหมวด เช่น ยา/ปฐมพยาบาล)
              try {
                const res = decodeVendorSell(await this.requestWithReconnect(CMD.CONTACT_BUY,
                  vendorSellPayload(g.map((x) => ({ instId: x.instanceId, qty: x.count, expectedKoen: unit * x.count })), ch)));
                paid = res.paid; recs = res.records;
              } catch (e) { if (!e.stopped) errN = e.message; else throw e; }
              if (paid > 0) { if (ch !== 2) this.log(`[stash] ขาย NPC ช่อง ${ch} สำเร็จ`); break; }
            }
            if (paid >= expected) {
              for (const x of g) st.remove(x.instanceId);
              got += paid; n += g.length;
              liqSold.push({ item: it.item, value: paid, qty: total, via: 'npc', liq: true, cost: expected });
            } else if (paid > 0 && recs?.length === g.length) { // จ่ายไม่ครบ — record i ตรงกับ inst i → ลบเฉพาะที่จ่าย
              for (let i = 0; i < g.length; i++) {
                if (!recs[i].paid) { unsellable.add(String(g[i].instanceId)); continue; }
                st.remove(g[i].instanceId); n++;
              }
              got += paid;
              liqSold.push({ item: it.item, value: paid, qty: total, via: 'npc', liq: true, cost: expected });
            } else {
              for (const x of g) unsellable.add(String(x.instanceId));
              this.log(`[stash] NPC ไม่รับ ${itemLabel(it.item)}×${total}: ${paid ? `จ่าย ${paid}/${expected}` : errN || 'ตอบ 0'}`);
            }
          }
          this.log(`[stash] เคลียร์ที่ ${tag} แถว ${plan.r} คอลัมน์ ${plan.c}: ขาย NPC ${n}/${plan.sell.length} ชิ้น +${got} koen`);
        }
        return syncStash().findBlock(w, h);
      };
      // รับเมล 1 กล่อง — เกมจริงรับทีละฉบับ (f2=mailId) และตอบ push 0x8100004 {f1:70} + ไม่มีของ เมื่อคลังเต็ม
      // รับทั้งกล่อง (f2=0) เป็น all-or-nothing: ติดชิ้นเดียวทั้งกล่องไม่ได้ → รับทีละฉบับ ฉบับไหนติดเคลียร์ที่แล้วรับซ้ำ
      const claimMailBox = async (box) => {
        const mails = decodeMailList(await this.requestWithReconnect(CMD.MAIL_LIST,
          Wire.concat(Wire.integer(1, box), Wire.integer(2, 0))));
        const want = mails.filter(mailClaimable);
        if (!want.length) return null; // ไม่มีจดหมายที่มีของแนบรอรับ
        const claimOne = async (mailId) => {
          const mark = pushBuf().length;
          const claimed = decodeMailClaim(await this.requestWithReconnect(CMD.MAIL_CLAIM,
            Wire.concat(Wire.integer(1, box), Wire.integer(2, mailId), Wire.integer(3, 1), Wire.integer(4, 0))));
          const full = !claimed.length && pushBuf().slice(mark).some((p) => {
            try { return p.message === 0x8100004 && Number(Wire.number(Wire.fields(p.payload), 1, 0n)) === 70; } catch { return false; }
          });
          return { claimed, full };
        };
        const claimed = [];
        const stuck = new Set(); // mailId ที่รับไม่ได้เพราะคลังเต็ม
        for (const m of want) {
          stop();
          const { claimed: c, full } = await claimOne(m.mailId);
          claimed.push(...c);
          if (full) stuck.add(m.mailId);
        }
        const wasFull = stuck.size > 0;
        for (const [w, h] of [[1, 1], [2, 2], [4, 2], [7, 2], [8, 4]]) { // ไม่รู้ขนาดของในเมล → เปิดที่จากเล็กไปใหญ่ แล้วกดรับซ้ำทุกขั้น
          if (!stuck.size) break;
          if (!(await ensureBlock(w, h, 'รับเมล'))) break;
          for (const id of [...stuck]) {
            const { claimed: c, full } = await claimOne(id);
            claimed.push(...c);
            if (!full) stuck.delete(id);
          }
        }
        const full = stuck.size > 0;
        // ตรวจซ้ำจากเซิร์ฟเวอร์: หลังรับแล้วยังเหลือจดหมายที่มีของแนบกี่ฉบับ
        let left = -1;
        try {
          left = decodeMailList(await this.requestWithReconnect(CMD.MAIL_LIST,
            Wire.concat(Wire.integer(1, box), Wire.integer(2, 0)))).filter(mailClaimable).length;
        } catch {}
        return { mails, waiting: want.length, claimed, full, wasFull, left };
      };

      // mail: claim market proceeds (+ other boxes) before trading
      if (opts.mail !== false) {
        r.mail = [];
        for (const box of [3, 1, 2, 4, 5, 6, 8, 9, 10]) {
          stop();
          try {
            const res = await claimMailBox(box);
            if (!res) continue;
            const { mails, waiting, claimed, full, wasFull, left } = res;
            const koen = claimed.filter((x) => x.item === MARKET_KIND).reduce((s, x) => s + x.count, 0);
            const others = claimed.filter((x) => x.item !== MARKET_KIND);
            const BOXNAME = { 1: 'ระบบ', 3: 'ตลาด', 6: 'กล่องรับของ' };
            r.mail.push({ box, mails: waiting, koen: koen || undefined, items: others.length || undefined, full: full || undefined });
            const got = [koen ? `เงิน ${koen.toLocaleString()} koen` : '', others.length ? `ของ ${others.length} ชิ้น` : ''].filter(Boolean).join(' + ');
            this.log(`[mail] ${BOXNAME[box] || `box ${box}`}: มีของรอรับ ${waiting} ฉบับ (จากทั้งหมด ${mails.length}) → ` +
              (full ? 'คลังเต็ม รับไม่ได้ (เคลียร์ที่ไม่สำเร็จ)'
                : claimed.mails ? `${wasFull ? 'คลังเต็ม → เคลียร์ที่แล้ว ' : ''}รับสำเร็จ ${claimed.mails} ฉบับ: ${got || 'ไม่มีของ'}`
                  : 'เซิร์ฟเวอร์ไม่ให้รับ (ไม่มีรายการในคำตอบ)') +
              (left >= 0 ? ` · ตรวจซ้ำ: เหลือรอรับ ${left} ฉบับ` : ''));
          } catch (e) { if (e.stopped) throw e; this.log(`[mail] box ${box}: ${e.message}`); }
        }
        if (!r.mail.length) this.log('[mail] เช็คทุกกล่องแล้ว — ไม่มีของรอรับ');
      }

      // The game sends both empty RPCs when collecting market proceeds, including
      // when there is nothing to collect (pcap 21_27_42, serials 145/147).
      const settleMarket = async () => {
        try {
          await this.requestWithReconnect(CMD.MARKET_COLLECT, Buffer.alloc(0));
          await this.requestWithReconnect(CMD.MARKET_SETTLE, Buffer.alloc(0));
          this.log('[market] รับเงิน/ยืนยันรายการตลาดแล้ว (ยอดอาจเป็น 0)');
        } catch (e) { this.log(`[market] รับเงิน: ${e.message}`); }
      };
      await settleMarket();
      // helper: claim market mail box → purchased items land in storage (real instanceIds via push)
      const claimBox = async (box) => {
        const mails = decodeMailList(await this.requestWithReconnect(CMD.MAIL_LIST,
          Wire.concat(Wire.integer(1, box), Wire.integer(2, 0))));
        if (!mails.length) return 0;
        await this.requestWithReconnect(CMD.MAIL_CLAIM,
          Wire.concat(Wire.integer(1, box), Wire.integer(2, 0), Wire.integer(3, 1), Wire.integer(4, 0)));
        return mails.length;
      };
      // scan session-level push buffer — รอด reconnect (dedupe ด้วย instId ที่ caller ถืออยู่)
      const collectPushes = (mark, itemId) => (this.allPushes || this.connection.pushes)
        .slice(mark)
        .flatMap((p) => { try { return p.message === 0x8100001 ? decodePushItems(p.payload) : []; } catch { return []; } })
        .filter((x) => (x.op === 1 || x.op === 3) && (!itemId || x.item === itemId));

      // รายการขายของตัวเองบนตลาด (0x8f20033)
      try {
        const sales = decodeMySales(await this.requestWithReconnect(0x8f20033, Buffer.alloc(0)));
        this.log(`[market] รายการขายของฉัน ${sales.length}${sales.length ? ': ' + sales.slice(0, 10).map((s) => `${itemLabel(s.item)}@${s.price}×${s.qty}`).join(', ') + (sales.length > 10 ? ' …' : '') : ''}`);
      } catch {}

      // สายข่าว: opts.contacts = {marginPct?, maxOffers?, maxBuys?}
      // scan NPC shops → buy fixed-price offers cheaper than market → resell
      if (opts.contacts) {
        r.contacts = { offers: 0, bought: [], sold: [] };
        try {
          const cMargin = opts.contacts.marginPct ?? 10;
          const cUnder = opts.contacts.sellUnder ?? opts.sellUnder ?? 1;
          const cSellLoss = opts.contacts.sellAtLoss !== false; // false = เก็บของไว้แทนขายต่ำกว่าทุน
          // ของที่ขายไม่สำเร็จ (bot/pending-sell.json) — เก็บเป็น fallback เท่านั้น
          // ของที่ซื้อ/แลกรอบนี้ลงกริดตัวละครพร้อมพิกัดทันที (INV_PUSH มี col/row)
          // → ขายเลยในขั้นตอนท้ายรอบเดียวกัน ไม่ต้องรอ relogin (พิสูจน์จาก pcap 03_35_15)
          const pendFile = 'bot/pending-sell.json';
          let pendAll = {};
          try { pendAll = JSON.parse(fs.readFileSync(pendFile, 'utf8')); } catch {}
          const pend = pendAll[email] || [];
          for (const e of pend) heldInst.add(String(e.instId)); // instId ของค้างขาย — ห้ามขาย NPC ตอนเคลียร์ที่ (กฎ: ขายตลาดเท่านั้น)
          let matsBoughtThisRun = 0;
          // itemId ที่พิสูจน์แล้วว่า type ลงตลาดไม่ได้ (-81204 บนของ unbound เท่านั้น — ของผูกไม่เข้าลิสต์นี้)
          // noMktInst (instId ที่ผูก/ล็อก) โหลดไว้ด้านบนแล้ว (scope run)
          const ctsAll = decodeContactList(await this.requestWithReconnect(CMD.CONTACT_LIST, Buffer.alloc(0)));
          const cOnly = opts.contacts.only;
          const cts = cOnly?.length ? ctsAll.filter((id) => cOnly.includes(id)) : ctsAll;
          if (cOnly?.length && !cts.length) {
            r.contacts.skip = `ไม่มี ${cOnly.map(cName).join('/')}`;
            this.log(`[contacts] บัญชีนี้ไม่มี ${cOnly.map(cName).join('/')} — ข้ามทั้งบัญชี`);
          }
          const offers = [];
          const barters = [];
          const seenShop = new Set(); // offer เดียวกันโผล่ทั้ง tab0+tab1 — เด้งซ้ำกันซื้อวัตถุดิบ/แลก 2 รอบ
          for (const cid of cts) {
            stop();
            try {
              const gifts = decodeContactGift(await this.requestWithReconnect(CMD.CONTACT_GIFT, contactGiftPayload(cid)));
              if (gifts.length) {
                r.contacts.gifts = (r.contacts.gifts || []).concat(gifts.map((g) => ({ cid, ...g })));
                this.log(`[gift] ${cName(cid)} → ${gifts.map((g) => `${itemLabel(g.item)}×${g.qty}`).join(', ')}`);
              }
            } catch {}
            // ปุ่ม "ได้รับไอเท็ม" — เผย offer จำกัดเวลา (0x80000d6 {f1:cid}) ก่อนสแกนร้าน
            try { await this.requestWithReconnect(CMD.CONTACT_GET_ITEMS, Wire.integer(1, cid)); } catch {}
            for (const tab of [0, 1]) {
              let entries = [];
              try {
                entries = decodeContactShop(await this.requestWithReconnect(CMD.CONTACT_SHOP, contactShopPayload(cid, tab)));
              } catch { continue; }
              for (const e of entries) {
                if (!e.item) continue;
                const sk = cid + ':' + e.shopId;
                if (seenShop.has(sk)) continue;
                seenShop.add(sk);
                const koen = e.costs.find((c) => c.item === MARKET_KIND);
                if (koen && e.costs.length === 1) {
                  offers.push({ cid, shopId: e.shopId, price: koen.qty, expiry: e.expiry });
                } else if (e.costs.length) {
                  barters.push({ cid, shopId: e.shopId, item: e.item, itemQty: e.itemQty, costs: e.costs });
                }
              }
            }
          }
          r.contacts.offers = offers.length;
          r.contacts.barterOffers = barters.length;
          this.log(`[contacts] ${cts.map(cName).join(', ')} → พบ ${offers.length} ข้อเสนอเงินสด + ${barters.length} แบบแลกของ`);
          // ── โฟลว์ตามเกมจริง (pcap 12_38_11): ถามราคา → เติมวัตถุดิบ → แลก → ขายตลาด → รับเงิน ──
          // ข้อเสนอเงินสด: ไม่แตะ — CONTACT_DETAIL (0x80000d3) คือคำสั่ง "ซื้อ/แลก" จริง ไม่ใช่ดูรายละเอียด
          // (เกมจริงไม่เคยส่งคำสั่งนี้นอกจากตอนกดแลก) และของเงินสดผูกทุกชิ้น ขายตลาดไม่ได้
          if (offers.length) this.log(`[contacts] ข้ามข้อเสนอเงินสด ${offers.length} รายการ (ของผูก ขายตลาดไม่ได้ — ไม่กดซื้อ)`);
          const npcT = await this.npcPriceTable().catch(() => new Map());
          npcTab = npcTab || npcT;
          const durFile = 'bot/item-dur.json';
          let durOf = { 301060016: 900, 301060003: 500 }; // ความทนทานเต็มของของรางวัล (เรียนรู้จากผลการแลก)
          try { Object.assign(durOf, JSON.parse(fs.readFileSync(durFile, 'utf8'))); } catch {}

          // ลงขายตลาดแบบเกมจริง: MARKET_BOOK(item,dur) → ราคาถูกสุด −1 → MARKET_SELL (dur + ค่าลงขาย)
          const sellOnMarket = async (insts, item, dur, cost, fromBarter = false) => {
            dur = insts[0]?.dur ?? dur; // dur จริงของชิ้น (slm.f6) สำคัญกว่าค่าประเภท — ส่งผิดโดน -89101, ขายรวมหลาย dur ต้องแยกกลุ่ม (caller)
            const qty = insts.reduce((s, i) => s + i.count, 0);
            let px = 0, tick = 0;
            try {
              const bookBuf = await this.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(item, dur));
              const levels = decodeOrderBook(bookBuf).filter((l) => l.item === item).sort((a, b) => a.price - b.price);
              tick = Number(Wire.number(Wire.fields(bookBuf), 6, 0n));
              if (levels.length) px = Math.max(1, levels[0].price - cUnder);
            } catch (e) { this.log(`[sell] ดูราคา ${item}: ${e.message}`); }
            const npc = npcT.get(item) || {};
            if (!px) px = npc.mid || npc.ref || 0; // ไม่มีใครขาย → ใช้ราคากลาง
            if (!px) { this.log(`[sell] ${item}: ไม่มีราคาตลาด — ไม่ลงขาย`); return false; }
            const npc0 = npc.vendor || 0;
            const estNet = Math.floor(px * qty * 0.93) - listingFee(npc0, px, qty);
            if (!cSellLoss && cost > 0 && estNet < cost) {
              this.log(`[sell] ${itemLabel(item)} ×${qty}: ขายแล้วขาดทุน (รับ ~${estNet} < ทุน ${cost}) — เก็บไว้ตามตั้งค่า`);
              return false;
            }
            // ฐานค่าลงขาย = ราคาฐาน (npc f5); tick ของสมุดราคา = ceil(ฐาน/50) → ถ้าไม่ตรง (ความทนทานไม่เต็ม) ใช้ฐานจาก tick
            let base = npc.vendor || 0;
            if (tick && Math.ceil(base / 50) !== tick) base = tick * 50 - 25;
            let lastErr = '', lastCode = 0;
            const stack = insts.length === 1 && (insts[0].count > 1 || Math.floor(item / 1e6) === 202); // กระสุน (202xxx) ต้อง SELL_STACK แม้เหลือ 1 นัด
            const lv = stack ? syncStash().live.get(String(insts[0].instanceId)) : null; // กองบนกริดต้องส่ง f5 พิกัด col/row ตาม pcap s=151
            const pos0 = stack ? (insts[0].col !== undefined ? { c: insts[0].col, r: insts[0].row } : (lv && lv.col !== undefined ? { c: lv.col, r: lv.row } : undefined)) : undefined;
            for (let cut = 0; cut < 3; cut++) { // -89122 = ราคาเกินเพดาน → ลดครึ่งแล้วลองใหม่ (แค่หาราคาไม่เจอ ห้ามจดชนิด)
              const fee0 = listingFee(base, px, qty);
              const estNet = Math.floor(px * qty * 0.93) - fee0;
              if (!cSellLoss && cost > 0 && estNet < cost) {
                this.log(`[sell] ${itemLabel(item)} ×${qty}: ขายแล้วขาดทุน (รับ ~${estNet} < ทุน ${cost}) — เก็บไว้ตามตั้งค่า`);
                return false;
              }
              lastCode = 0;
              const stackPl = (p, fee) => marketSellStackPayload(insts[0].instanceId, item, qty, px, qty, 1, dur, 0, fee, p);
              for (const dlt of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6]) {
                stop();
                const fee = Math.max(1, fee0 + dlt);
                try {
                  checkSellRes(stack
                    ? await this.requestWithReconnect(CMD.MARKET_SELL_STACK, stackPl(pos0, fee))
                    : await this.requestWithReconnect(CMD.MARKET_SELL, marketSellPayload(insts, item, px, dur, 0, fee)));
                  for (const i of insts) syncStash().remove(i.instanceId);
                  if (rewardNoMkt.delete(item)) saveRewardNoMkt(); // ขายได้จริง → ชนิดนี้ไม่ผูกแล้ว แก้ตัวเอง
                  if (fromBarter && !rewardOk.has(item)) { rewardOk.add(item); saveRewardOk(); } // ของแลกขายตลาดได้จริง → ชนิดนี้พิสูจน์แล้ว
                  r.contacts.sold.push({ item, price: px, qty, via: 'market', cost });
                  this.log(`[sell] ลงตลาด ${item} ×${qty} @${px} (ค่าลงขาย ${fee}${dlt ? `, สูตรคำนวณได้ ${fee0}` : ''}${dur ? `, ทนทาน ${dur}` : ''}) ทุน ${cost} → คาดกำไร ~${Math.floor(px * qty * 0.93) - fee - cost}`);
                  try { fs.appendFileSync('bot/fee-log.jsonl', JSON.stringify({ item, px, qty, dur, base, tick, fee, fee0 }) + '\n'); } catch {}
                  return true;
                } catch (e) {
                  if (e.stopped) throw e;
                  lastErr = e.message; lastCode = Number(e.code);
                  if (lastCode === -81204 || lastCode === -89113 || lastCode === -89120 || lastCode === -89101) { // ชิ้นผูก/ล็อก/สภาพไม่ขายได้ — จด instId เท่านั้น ชนิดเดียวกันชิ้นอื่นอาจขายได้ (เช่น ของแลกดิค)
                    if (insts.length === 1) { // ชิ้นเดียวชัดเจนว่าผูก → จด instId (+ชนิดถ้าเป็นของแลก) — ถ้าเป็นกลุ่มรอ sellItems แยกทีละชิ้นก่อนค่อยจด
                      noMktInst.add(String(insts[0].instanceId)); saveNoMktInst();
                      if (fromBarter && (lastCode === -81204 || lastCode === -89113)) { // ของแลกสดโดนปฏิเสธ = ชนิดนี้อาจผูกตั้งแต่แลก → จำไว้ประเมินดีลด้วยราคา NPC
                        rewardNoMkt.add(item); saveRewardNoMkt();
                        if (rewardOk.delete(item)) saveRewardOk();
                      }
                    }
                  }
                  if (lastCode === -81206) mktFull = true; // ช่องขายเต็ม → เก็บของไว้ อย่ายิงตลาดต่อรอบนี้
                  if (lastCode !== -80001) break; // -80001 = ค่าพารามิเตอร์ไม่ตรง (น่าจะค่าลงขาย) → ลองค่าใกล้เคียง
                }
              }
              // -80001 ทุก fee → พิกัดโมเดลอาจคลาด — ลองครั้งสุดท้ายแบบไม่ส่ง f5
              if (stack && lastCode === -80001 && pos0) {
                try {
                  const fee = fee0;
                  checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL_STACK, stackPl(undefined, fee)));
                  for (const i of insts) syncStash().remove(i.instanceId);
                  if (rewardNoMkt.delete(item)) saveRewardNoMkt();
                  if (fromBarter && !rewardOk.has(item)) { rewardOk.add(item); saveRewardOk(); }
                  r.contacts.sold.push({ item, price: px, qty, via: 'market', cost });
                  this.log(`[sell] ลงตลาด ${item} ×${qty} @${px} (ไม่มี f5, ค่าลงขาย ${fee}) ทุน ${cost} → คาดกำไร ~${Math.floor(px * qty * 0.93) - fee - cost}`);
                  try { fs.appendFileSync('bot/fee-log.jsonl', JSON.stringify({ item, px, qty, dur, base, tick, fee, fee0 }) + '\n'); } catch {}
                  return true;
                } catch (e) { if (e.stopped) throw e; lastErr = e.message; lastCode = Number(e.code); }
              }
              if (lastCode !== -89122) break;
              px = Math.max(1, Math.floor(px * 0.5));
              this.log(`[sell] ${itemLabel(item)} ราคาเกินเพดาน → ลอง @${px}`);
            }
            // SELL_STACK payload เทียบ pcap s=151 ทีละไบต์แล้ว — f5 พิกัดส่งถูกและทุก fee ล้มด้วย -80001
            // เหลือตัวแปรเดียวคือตัว instance → กองนี้ผูกตลาด (SELL_STACK ตอบ -80001 แทน -81204 เช่น กระสุนของแลก)
            if (stack && pos0 && lastCode === -80001) {
              for (const i of insts) noMktInst.add(String(i.instanceId));
              saveNoMktInst();
              if (fromBarter) { rewardNoMkt.add(item); saveRewardNoMkt(); if (rewardOk.delete(item)) saveRewardOk(); }
            }
            this.log(`[sell] ตลาดปฏิเสธ ${item} ×${qty} @${px} (ฐาน ${base}, tick ${tick}${stack ? `, f5=${pos0 ? pos0.c + ',' + pos0.r : 'ไม่มี'}` : ''}): ${lastErr}`);
            return false;
          };
          const sellItems = async (items, item, dur, cost, fromBarter = false) => {
            const is202 = Math.floor(item / 1e6) === 202; // กระสุน: ทุกกองต้องผ่าน SELL_STACK แม้ count=1
            const singles = items.filter((i) => i.count === 1 && !is202), stacks = items.filter((i) => i.count > 1 || is202);
            const total = items.reduce((s, i) => s + i.count, 0) || 1;
            // ชิ้นเดี่ยวชนิดเดียวกันรวม listing เดียว (เกมรองรับ เช่น 301020027 ×3) — ถ้ากลุ่มโดนปฏิเสธ (อาจมีชิ้นผูกปน) ค่อยลองทีละชิ้น
            // รวมได้เฉพาะชิ้น dur=0 — listing ส่ง dur ค่าเดียว ของมีทนทานรวมกลุ่มโดน -81204 แม้ dur เท่ากัน
            // (พิสูจน์: 401050003 dur1 ×3 → -81204 แต่ ×1 ผ่านทุกชิ้น; 201050110 dur0 ×3 ผ่าน)
            const byDur = new Map();
            for (const i of singles) { const k = i.dur ?? dur; (byDur.get(k) || byDur.set(k, []).get(k)).push(i); }
            const groups = [...byDur.entries()].flatMap(([k, arr]) => k ? arr.map((i) => [i]) : [arr])
              .concat(stacks.map((s) => [s]));
            const failed = [];
            const instsLock = (arr) => arr.every((i) => noMktInst.has(String(i.instanceId)));
            for (const g of groups) {
              const n = g.reduce((s, i) => s + i.count, 0);
              const costN = Math.round(cost * n / total);
              // ขายตลาดเท่านั้น — ไม่ขายสายข่าว: ตลาดเต็ม/กระสุน ≤10/ชิ้นผูก → เก็บเข้าคลัง (pending) รอลงรอบหน้า
              let sold = !mktFull && !(is202 && n <= 10) && !instsLock(g) && await sellOnMarket(g, item, dur, costN, fromBarter);
              if (!sold && g.length > 1 && !mktFull && !instsLock(g)) { // ของเพิ่งแลกสดๆ บางทีโดนปฏิเสธชั่วคราว → พักแล้วลองกลุ่มอีกครั้งก่อนแยกขาย
                await new Promise((r2) => setTimeout(r2, 2500));
                sold = !mktFull && await sellOnMarket(g, item, dur, costN, fromBarter);
              }
              if (!sold && g.length > 1) { // กลุ่มโดนปฏิเสธ → ลองทีละชิ้น (บางชิ้นอาจผูก บางชิ้นขายได้)
                for (const i of g) {
                  const cn = Math.round(cost * i.count / total);
                  const s1 = !mktFull && !instsLock([i]) && await sellOnMarket([i], item, dur, cn, fromBarter);
                  if (!s1) failed.push({ instId: String(i.instanceId), item, dur, count: i.count, cost: cn, barter: fromBarter || undefined });
                }
                continue;
              }
              if (!sold) failed.push(...g.map((i) => ({ instId: String(i.instanceId), item, dur, count: i.count, cost: Math.round(cost * i.count / total), barter: fromBarter || undefined })));
            }
            return failed;
          };

          // ของรางวัลที่รอบก่อนลงขายไม่สำเร็จ → ลองใหม่ (เฉพาะชิ้นที่ยังอยู่ในคลัง)
          // รวมชิ้นชนิด+ทนทานเดียวกันเป็น listing เดียว — ของเก่าขายกลุ่มได้แน่ ลดการกินช่องตลาด 8 ช่อง
          const keepPend = [];
          const rewardQueue = new Map(); // item → {insts, cost, entries:[{b, gotQty}]} — สะสมของรางวัลขายรวมทีเดียว (ลดลิสติ้งซ้ำชนิดเดียวกันจากหลาย rep)
          const pendGroups = new Map(); // `${item}:${dur}` → {insts, cost, barter}
          for (const e of pend) {
            const live = e.instId && syncStash().live.get(String(e.instId));
            if (!live || live.item !== e.item) continue;
            const k = `${e.item}:${e.dur || 0}`;
            const g = pendGroups.get(k) || { item: e.item, dur: e.dur || 0, insts: [], cost: 0, barter: false };
            g.insts.push({ instanceId: live.instanceId, count: live.count, dur: live.dur ?? e.dur });
            g.cost += e.cost || 0; g.barter = g.barter || !!e.barter;
            pendGroups.set(k, g);
          }
          for (const g of pendGroups.values()) {
            stop();
            if (g.insts.every((i) => noMktInst.has(String(i.instanceId)))) continue; // ผูกตลาดถาวร (พิสูจน์แล้ว -81204/NPC ตอบ 0) — ค้างติดคลังไปเลย อย่านับ pending ให้ผลลัพธ์แกว่ง
            const heldP = await sellItems(g.insts, g.item, g.dur, g.cost, g.barter);
            keepPend.push(...heldP);
            for (const h of heldP) heldInst.add(String(h.instId));
          }

          if (barters.length && !r.contacts.skip) {
            // 1) ถามราคา (0x8f40111) วัตถุดิบ + ของรางวัล
            const want = new Map();
            for (const b of barters) {
              want.set(b.item, Math.max(want.get(b.item) || 0, b.itemQty));
              for (const cc of b.costs) if (cc.item !== MARKET_KIND) want.set(cc.item, Math.max(want.get(cc.item) || 0, cc.qty));
            }
            const rewardIds = new Set(barters.map((b) => b.item));
            const quotes = new Map(); // item → levels[{price, qty, dur}]
            const ids = [...want.keys()];
            for (let i = 0; i < ids.length; i += 10) {
              stop();
              try {
                const reqs = ids.slice(i, i + 10).map((id) => ({ item: id, qty: want.get(id), dur: rewardIds.has(id) ? (durOf[id] || 0) : 0 }));
                for (const q of decodeQuote(await this.requestWithReconnect(CMD.MARKET_QUOTE, quotePayload(reqs)))) {
                  const a = quotes.get(q.item) || [];
                  a.push(q); quotes.set(q.item, a);
                }
              } catch (e) { if (e.stopped) throw e; this.log(`[contacts] ถามราคา: ${e.message}`); }
            }
            const levelsOf = (id) => (quotes.get(id) || []).slice().sort((a, b) => a.price - b.price);
            const fillCost = (id, qty) => {
              let left = qty, cost = 0, top = 0;
              for (const l of levelsOf(id)) {
                const n = Math.min(left, l.qty);
                cost += n * l.price; left -= n; top = l.price;
                if (!left) break;
              }
              return left ? null : { cost, top };
            };
            // 2) ประเมินกำไร: รายรับ = ราคาถูกสุด−1 หักภาษี ~7% และค่าลงขาย | ต้นทุน = ราคาวัตถุดิบตามจำนวนที่ต้องซื้อ
            const deals = [];
            for (const b of barters) {
              if (noMktIds.has(b.item) || pendingItems.has(b.item)) continue;
              let matCost = 0, ok = true;
              for (const cc of b.costs) {
                if (cc.item === MARKET_KIND) { matCost += cc.qty; continue; }
                const f = fillCost(cc.item, cc.qty);
                if (!f) { ok = false; break; }
                matCost += f.cost;
              }
              if (!ok || matCost <= 0) continue;
              const npc = npcT.get(b.item) || {};
              const low = levelsOf(b.item)[0]?.price || 0;
              const rNoMkt = rewardNoMkt.has(b.item); // ของแลกชนิดนี้เคยโดนตลาดปฏิเสธ (-81204) = ผูก → ขายไม่ได้เลยทั้งตลาดและ NPC (พิสูจน์: NPC ตอบ 0) → มูลค่า 0
              // ชนิดที่ยังไม่เคยพิสูจน์ว่าขายได้ (ไม่อยู่ rewardOk) — ของแลก ~3 ใน 4 ผูกตลาด → จำกัดทุนสำรวจ
              const probe = !rNoMkt && !rewardOk.has(b.item);
              const unit = rNoMkt ? 0 : (low ? low - cUnder : Math.floor((npc.mid || npc.ref || 0) * 0.9)); // ไม่มีราคาสด → ประเมินจากราคากลาง (est)
              if (unit <= 0) continue;
              const net = rNoMkt ? unit * b.itemQty : Math.floor(unit * b.itemQty * 0.93) - listingFee(npc.vendor || 0, unit, b.itemQty);
              const profit = net - matCost;
              deals.push({ ...b, matCost, sellAt: unit, mktLow: low, profit, margin: profit / matCost * 100, est: !low && !rNoMkt, npc: rNoMkt, probe });
            }
            deals.sort((a, b) => b.profit - a.profit);
            const probeCap = opts.contacts?.probeCap ?? 5000; // เพดานทุนต่อดีลสำรวจ — ผูก = เสียทั้งก้อน อย่าเสี่ยงเกิน
            const good = deals.filter((d) => d.profit > 0 && d.margin >= (d.est ? Math.max(cMargin, 30) : cMargin) && (!d.probe || d.matCost <= probeCap)); // ราคาประเมิน → ต้องเผื่อกำไรมากกว่า
            // จัดลำดับ: ดีลที่กินวัตถุดิบที่มีในคลังอยู่แล้วมาก่อน — แลกกินของ = เคลียร์ช่องฟรี (โดยเฉพาะของล็อกรายการอยากซื้อ)
            {
              const inv = new Map();
              for (const m of syncStash().live.values()) inv.set(m.item, (inv.get(m.item) || 0) + m.count);
              const owned = (d) => d.costs.reduce((s, cc) => cc.item === MARKET_KIND ? s : s + Math.min(inv.get(cc.item) || 0, cc.qty), 0);
              good.sort((a, b) => (owned(b) - owned(a)) || (b.profit - a.profit));
            }
            const bad = deals.filter((d) => !good.includes(d));
            const dealHead = `[tbl] ไอเท็ม | จำนวน | ทุน~ | ขาย | กำไร | %`;
            const dealLine = (d) =>
              `[tbl] ${itemLabel(d.item)} | ×${d.itemQty} | ${d.matCost.toLocaleString()} | ${(d.sellAt * d.itemQty).toLocaleString()} | ${d.profit >= 0 ? '+' : ''}${d.profit.toLocaleString()} | ${d.margin.toFixed(0)}%${d.est ? '≈' : ''}${d.npc ? '→NPC' : ''}`;
            this.log(`[contacts] ดีลที่จะทำ ${good.length}/${deals.length} (กำไร ≥${cMargin}%${good.some((d) => d.est) ? ', ต้อง ≥30% ถ้าราคาประเมิน' : ''}):`);
            if (good.length) this.log(dealHead + '\n' + good.map(dealLine).join('\n'));
            if (bad.length) this.log(`[contacts] ไม่ทำ — ขาดทุน/กำไรต่ำ ${bad.length} ดีล:\n` + dealHead + '\n' + bad.map(dealLine).join('\n'));
            if (deals.length < barters.length) this.log(`[contacts] ประเมินไม่ได้ ${barters.length - deals.length} ดีล (วัตถุดิบ/ของรางวัลไม่มีราคาตลาด หรือของรางวัลอยู่ในรายการอยากซื้อ)`);
            // 3) ทำทีละดีล: หาที่วาง → เติมวัตถุดิบ (0x8f40112) → แลก → ขายตลาด
            // dry-run: จำลองบนสำเนาคลังก่อนขายของจริง — ถ้าวางวัตถุดิบ+ของรางวัลไม่ครบ ข้ามดีลโดยไม่ขายอะไรเลย
            const canPlaceAll = async (d, dflt) => {
              if (!npcTab) npcTab = await this.npcPriceTable().catch(() => new Map());
              const st = syncStash();
              const dry = st.clone();
              const mval = mktValue;
              const cap = Math.max(5000, d.profit);
              let mi = 0;
              const lockedDry = new Set(); // noMktInst ย้ายได้ (ตรงกับ ensureBlock) — ของผูกคือตัวกินที่ ต้องขยับออก
              for (const it of st.live.values()) if (pendingItems.has(it.item) || protectItems.has(it.item)) lockedDry.add(String(it.instanceId));
              const tryPlace = (w, h, tag) => {
                let pos = dry.findBlock(w, h);
                if (!pos) { // ลองจัดคลังจำลองก่อน (ตรงกับแผน 0 ใน ensureBlock) — ย้ายเท่าที่ย้ายได้ ชิ้นติดถือว่าขายออก
                  const pk = dry.repackPlan(w, h, lockedDry, (it) => mval(it) !== null || liqValue(it) !== null);
                  if (pk) { dry.applyLayout(pk.moves); for (const s of pk.stuck) dry.remove(s.instanceId); pos = dry.findBlock(w, h); }
                }
                if (!pos) {
                  const mPlan = dry.planFreeSimple(w, h, mval);
                  const plan = mPlan || dry.planFree(w, h, liqValue);
                  if (!plan || (!mPlan && plan.cost > cap)) return false;
                  for (const it of plan.sell) dry.remove(it.instanceId);
                  if (!mPlan) dry.occupyFirstFree(plan.sell.length, MARKET_KIND, `$m${mi++}_`); // ขาย NPC → กองเงินกลับมาทับช่องว่างแรก ๆ
                  pos = dry.findBlock(w, h);
                  if (!pos) return false;
                }
                dry.reserve(tag, pos.c, pos.r, w, h);
                return true;
              };
              for (const cc of d.costs) {
                if (cc.item === MARKET_KIND) continue;
                let left = cc.qty;
                for (const m of st.live.values()) if (m.item === cc.item) left -= m.count;
                if (left <= 0) continue;
                const [w, h] = knownSizes()[cc.item] || dflt;
                for (let i = 0; i < left; i++) if (!tryPlace(w, h, `dry:${cc.item}:${i}`)) return false;
              }
              const [rw, rh] = rewardBlock(d.item, d.itemQty, itemGroup.get(d.item));
              return tryPlace(rw, rh, 'dry:reward');
            };
            let estDone = 0, dealsDone = 0;
            for (const d of good) {
              stop();
              if (dealsDone >= (opts.contacts.maxBarter ?? 5)) break;
              if ((d.est || d.probe) && estDone >= (opts.contacts.maxEst ?? 1)) { this.log(`[contacts] ข้าม ${itemLabel(d.item)}: เกินโควตาดีลเสี่ยงต่อรอบ${d.probe && !d.est ? ' (ชนิดยังไม่พิสูจน์ — อาจผูกตลาด)' : ''}`); continue; } // ดีลเสี่ยง (ราคาประเมิน/ชนิดไม่พิสูจน์) → จำกัดต่อรอบ
              if (barterDone.has(d.shopId)) { this.log(`[contacts] ข้าม ${itemLabel(d.item)}: สิทธิ์แลกหมดแล้ววันนี้`); continue; }
              let refetched = false; // ออฟเฟอร์หมุน spec วัตถุดิบได้เอง → re-fetch ได้ครั้งเดียวต่อดีล
              for (let rep = 0; rep < 8; rep++) { // วนกดแลกซ้ำจนครบสิทธิ์ — เซิร์ฟเวอร์ตอบ error (เช่น -80600) เมื่อของในดีลหมด
                stop();
                if (rep && (rewardNoMkt.has(d.item) || mktFull)) break; // ของรางวัลผูก / ช่องขายเต็ม → อย่าตุนเพิ่ม
                const bal = money();
                if (d.matCost * 1.1 > bal) {
                  this.log(rep
                    ? `[contacts] ${itemLabel(d.item)}: หยุดแลกหลัง ${rep} ครั้ง — เงินเหลือ ${bal} ไม่พอรอบต่อไป`
                    : `[contacts] ข้าม ${itemLabel(d.item)}: เงินไม่พอ (ต้องใช้ ~${d.matCost}, มี ${bal})`);
                  break;
                }
                protectItems.clear();
                for (const cc of d.costs) if (cc.item !== MARKET_KIND) protectItems.add(cc.item);
                // เติมวัตถุดิบ: ซื้อผ่านตลาดปกติ → ของเข้าเมลกล่องตลาด → รับเมล (server วางเอง)
                // เดิมใช้ quickBuy ที่ต้องส่งพิกัด — ไม่รู้ขนาดจริงของไอเท็มทำให้ -80061 ทุกครั้ง
                const collectMats = () => {
                  const used = new Set(), out = [];
                  let complete = true;
                  for (const cc of d.costs) {
                    if (cc.item === MARKET_KIND) continue;
                    let left = cc.qty;
                    for (const m of syncStash().live.values()) {
                      if (left <= 0) break;
                      const id = String(m.instanceId);
                      if (m.item !== cc.item || used.has(id) || heldInst.has(id)) continue; // ข้ามชิ้นที่ลงขายอยู่ — แลกไม่ได้ (-80001)
                      const take = Math.min(left, m.count);
                      out.push({ instId: m.instanceId, itemId: cc.item, qty: take });
                      used.add(id); left -= take;
                    }
                    if (left > 0) complete = false;
                  }
                  return { out, complete };
                };
                const have = collectMats();
                let mats = have.out, ok = have.complete;
                if (!ok) {
                  const buys = [];
                  let noSrc = 0;
                  for (const cc of d.costs) {
                    if (cc.item === MARKET_KIND) continue;
                    const have = mats.filter((m) => m.itemId === cc.item).reduce((s, m) => s + m.qty, 0);
                    const left = cc.qty - have;
                    if (left <= 0) continue;
                    const f = fillCost(cc.item, left);
                    if (!f) { noSrc = cc.item; break; }
                    buys.push({ item: cc.item, qty: left, maxPrice: Math.ceil(f.top * 1.15) });
                  }
                  if (noSrc) { this.log(`[contacts] ข้าม ${itemLabel(d.item)}: ${itemLabel(noSrc)} ไม่มีในตลาด`); break; }
                  if (!(await canPlaceAll(d, [2, 2]))) { this.log(`[contacts] ข้าม ${itemLabel(d.item)}: จำลองคลังแล้ววางไม่ครบ`); break; }
                  const before = money();
                  let boughtAny = false;
                  for (const b of buys) {
                    let left = b.qty;
                    for (let guard = 0; guard < 10 && left > 0; guard++) {
                      stop();
                      let low;
                      try {
                        low = decodeOrderBook(await this.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(b.item)))
                          .filter((l) => l.item === b.item).sort((x, y) => x.price - y.price)[0];
                      } catch (e) { if (e.stopped) throw e; }
                      let progress = false;
                      if (low && low.price <= b.maxPrice) {
                        try {
                          const res = decodeBuyStackRes(await this.requestWithReconnect(CMD.MARKET_BUY_STACK,
                            marketBuyStackPayload(b.item, left, low.price + 1)));
                          if (res?.bought) { left -= res.bought; progress = boughtAny = true; }
                          else if (res && res.status) this.log(`[contacts] ซื้อ ${itemLabel(b.item)}: BUY_STACK status=${res.status}`);
                        } catch (e) { if (e.stopped) throw e; }
                      }
                      if (!progress) { // ซื้อ stack ไม่ได้ (non-fungible) หรือราคาเลยเพดาน → ลอง listing ทีละชิ้น
                        try {
                          const ls = decodeMarketListings(await this.requestWithReconnect(CMD.MARKET_LIST, marketListPayload(b.item)))
                            .filter((l) => l.item === b.item).sort((x, y) => x.price - y.price);
                          for (const l of ls) {
                            if (left <= 0 || l.price > b.maxPrice) break;
                            stop();
                            try {
                              await this.requestWithReconnect(CMD.MARKET_BUY, marketBuyPayload(l.orderId, l.item));
                              left -= 1; progress = boughtAny = true;
                            } catch (e) { if (e.stopped) throw e; }
                          }
                        } catch (e) { if (e.stopped) throw e; }
                      }
                      if (!progress) break;
                    }
                    if (left > 0) this.log(`[contacts] ซื้อ ${itemLabel(b.item)} ได้ ${b.qty - left}/${b.qty} — ราคาเลยเพดาน ${b.maxPrice} หรือของหมด`);
                  }
                  if (boughtAny) {
                    // server สร้างเมล async — poll จนเห็นของรอรับก่อน claim (server วางของลงคลังเอง)
                    let cm = null;
                    for (let t = 0; t < 5; t++) {
                      await new Promise((r2) => setTimeout(r2, 900));
                      cm = await claimMailBox(3).catch(() => null);
                      if (cm?.waiting || cm?.claimed?.length) break;
                    }
                    syncStash();
                    matsBoughtThisRun += cm?.claimed?.length || 0;
                    this.log(`[contacts] ซื้อวัตถุดิบ ${buys.map((b) => `${itemLabel(b.item)}×${b.qty}`).join(', ')} จ่าย ${before - money()} koen → ${cm?.claimed?.length ? 'รับเมลลงคลัง' : 'เมลยังว่าง (ของอาจมาช้า)'}${cm?.full ? ' (คลังเต็ม — บางชิ้นค้างเมล)' : ''}`);
                  }
                  const after = collectMats();
                  mats = after.out; ok = after.complete;
                  if (!ok) this.log(`[contacts] ข้าม ${itemLabel(d.item)}: เติมวัตถุดิบไม่ครบ (ของที่ซื้อได้อาจค้างเมล — ใช้รอบหน้า)`);
                }
                if (!ok) break;
                if (!rep) { dealsDone++; if (d.est || d.probe) estDone++; }

                // แลก — -80061 = ไม่มีที่วางของรางวัล → เคลียร์ที่แล้วลองอีกครั้ง
                let ex = null;
                for (let attempt = 0; attempt < 3; attempt++) {
                  try {
                    ex = decodeContactExchange(await this.requestWithReconnect(CMD.CONTACT_DETAIL, contactExchangePayload(d.shopId, mats)));
                  } catch (e) { if (e.stopped) throw e; ex = { error: e.message, items: [] }; }
                  if (ex.error !== -80061) break;
                  const [w, h] = attempt ? [STASH_W, 4] : rewardBlock(d.item, d.itemQty, itemGroup.get(d.item));
                  this.log(`[contacts] แลก ${itemLabel(d.item)}: คลังไม่มีที่วางของรางวัล (-80061) → เคลียร์ที่ ${w}×${h}`);
                  if (!(await ensureBlock(w, h, `ของรางวัล ${itemLabel(d.item)}`, Math.max(5000, d.profit)))) break;
                }
                // -80001/-80608 = mats ไม่ตรงสเปค — ร้านแลกของหมุน spec วัตถุดิบเองระหว่าง fetch→exchange (พิสูจน์: โน๊ตบุ๊ค ×1→×4)
                // → re-fetch ออฟเฟอร์; ถ้า spec เปลี่ยนจริง อัปเดต costs แล้ว continue (rep ถัดไปเติม mats ตาม spec ใหม่เอง)
                if ((ex.error === -80001 || ex.error === -80608) && !refetched) {
                  refetched = true;
                  let fresh = null;
                  for (let tab = 0; tab < 6 && !fresh; tab++) {
                    stop();
                    try {
                      fresh = decodeContactShop(await this.requestWithReconnect(CMD.CONTACT_SHOP, contactShopPayload(d.cid, tab)))
                        .find((e2) => e2.shopId === d.shopId);
                    } catch (e2) { if (e2.stopped) throw e2; }
                  }
                  if (fresh && fresh.item === d.item && fresh.itemQty === d.itemQty) {
                    const same = fresh.costs.length === d.costs.length
                      && fresh.costs.every((cc, i) => cc.item === d.costs[i]?.item && cc.qty === d.costs[i]?.qty);
                    if (!same) {
                      d.costs = fresh.costs;
                      let mc = 0, okMc = true;
                      for (const cc of d.costs) {
                        if (cc.item === MARKET_KIND) { mc += cc.qty; continue; }
                        const f = fillCost(cc.item, cc.qty);
                        if (!f) { okMc = false; break; }
                        mc += f.cost;
                      }
                      if (okMc) {
                        d.matCost = mc;
                        this.log(`[contacts] สเปค ${itemLabel(d.item)} หมุนไป — วัตถุดิบใหม่ ${d.costs.filter((cc) => cc.item !== MARKET_KIND).map((cc) => `${itemLabel(cc.item)}×${cc.qty}`).join(', ')} → เติมแล้วลองใหม่`);
                        continue;
                      }
                    }
                  } else if (!fresh) this.log(`[contacts] ข้อเสนอ ${itemLabel(d.item)} (shopId ${d.shopId}) ถูกถอดไปแล้ว`);
                }
                if (ex.error || !ex.items.length) {
                  if (ex.error === -80600) { barterDone.add(d.shopId); saveBarterDone(); } // สิทธิ์หมด → ไม่ซื้อวัตถุดิบดีลนี้ซ้ำทั้งวัน
                  this.log(rep
                    ? `[contacts] ${itemLabel(d.item)}: สิทธิ์แลกหมดหลังทำ ${rep} ครั้ง (code ${ex.error ?? 'ไม่มีของ'})`
                    : `[contacts] แลก ${itemLabel(d.item)} (shopId ${d.shopId}) ไม่สำเร็จ: code ${ex.error ?? 'ไม่มีของ'} — วัตถุดิบยังอยู่ในคลัง`);
                  break;
                }
                await new Promise((r2) => setTimeout(r2, 300));
                syncStash();
                const dur = ex.items[0].dur || 0;
                if (dur && durOf[d.item] !== dur) { durOf[d.item] = dur; try { fs.writeFileSync(durFile, JSON.stringify(durOf)); } catch {} }
                const gotQty = ex.items.reduce((s, x) => s + x.count, 0);
                r.contacts.bought.push({ item: d.item, paid: d.matCost, sellAt: d.sellAt, mktLow: d.mktLow, cname: cName(d.cid) + '(แลก)', qty: gotQty, unbound: true });
                this.log(`[contacts] แลกได้ ${itemLabel(d.item)} ×${gotQty}${dur ? ` (ทนทาน ${dur})` : ''} จาก ${cName(d.cid)}${rep ? ` (รอบที่ ${rep + 1})` : ''} → เข้าคิวขาย`);
                let q = rewardQueue.get(d.item);
                if (!q) rewardQueue.set(d.item, q = { insts: [], cost: d.matCost, sellAt: d.sellAt, entries: [] });
                for (const x of ex.items) q.insts.push(x);
                q.entries.push({ b: r.contacts.bought[r.contacts.bought.length - 1], gotQty });
              }
            }
          }
          // ขายของรางวัลที่สะสม — ชนิด+dur เดียวกันรวมลิสติ้งเดียว (sellItems จัดกลุ่มตาม dur อยู่แล้ว)
          for (const [item, q] of rewardQueue) {
            stop();
            const held = await sellItems(q.insts, item, q.insts[0]?.dur || 0, q.cost, true);
            keepPend.push(...held);
            for (const h of held) heldInst.add(String(h.instId));
            if (held.length) { // ของรางวัลค้างขาย = ตลาดไม่รับ → นับมูลค่าที่ขายได้จริง (ราคา NPC) ไม่ใช่ราคาตลาด
              let hq = held.reduce((s, x) => s + (x.count || 1), 0);
              for (let i = q.entries.length - 1; i >= 0 && hq > 0; i--) { // ค้าง = ของรอบหลังก่อน
                const e = q.entries[i], take = Math.min(hq, e.gotQty); hq -= take;
                e.b.sellAt = Math.round(((e.gotQty - take) * e.b.sellAt + take * vendorUnitPrice(npcT, item)) / e.gotQty);
                e.b.held = (e.b.held || 0) + take;
              }
            }
          }
          if (liqSold.length) {
            r.contacts.sold.push(...liqSold);
            const mk = liqSold.filter((x) => x.via === 'market'), np = liqSold.filter((x) => x.via !== 'market');
            this.log(`[stash] รวมเคลียร์ที่ ${liqSold.length} รายการ: ` +
              [mk.length ? `ลงตลาด ${mk.length} ชิ้น ~+${mk.reduce((s, x) => s + x.value, 0)}` : '', np.length ? `ขาย NPC ${np.length} ชิ้น +${np.reduce((s, x) => s + x.value, 0)}` : ''].filter(Boolean).join(', ') + ' koen');
          }
          pendAll[email] = keepPend;
          try { fs.writeFileSync(pendFile, JSON.stringify(pendAll, null, 2)); } catch {}
          if (keepPend.length) this.log(`[sell] ค้างลงขาย ${keepPend.length} ชิ้น — ลองใหม่รอบหน้า: ${keepPend.map((e) => e.item).join(', ')}`);
          // 4) ท้ายรอบ: รับเงินตลาด + เมลกล่องตลาด (เกมจริง: MKT_COLLECT → MKT_SETTLE → MAIL_CLAIM box 3)
          await settleMarket();
          try {
            const res = await claimMailBox(3);
            if (res?.claimed.length) {
              const koen = res.claimed.filter((x) => x.item === MARKET_KIND).reduce((s, x) => s + x.count, 0);
              this.log(`[mail] ตลาด (ท้ายรอบ): รับ ${koen ? koen.toLocaleString() + ' koen' : res.claimed.length + ' items'}`);
            }
          } catch (e) { if (e.stopped) throw e; }
        } catch (e) { if (e.stopped) throw e; this.log(`[contacts] ${e.message}`); }
      }

      // full-auto: opts.auto = {items[], marginPct, sellUnder, maxItems, sellInv}
      // scan the whole catalog → compute budget from the account's koen → trade top spreads
      if (opts.auto && !r.contacts?.skip && !opts.auto.items?.length && opts.auto.sellInv)
        opts.auto.items = [...new Set((this.connection?.inventory || []).map((st) => st.item))];
      if (opts.auto?.items?.length && !r.contacts?.skip) {
        r.auto = { scanned: 0, picks: [] };
        const marginPct = opts.auto.marginPct ?? 10;
        const CHUNK = 25;
        const books = new Map();
        for (let c = 0; c < opts.auto.items.length; c += CHUNK) {
          stop();
          const part = decodeBatchBook(await this.requestWithReconnect(CMD.MARKET_BATCH_BOOK,
            marketBatchBookPayload(opts.auto.items.slice(c, c + CHUNK))));
          for (const [id, b] of part) books.set(id, b);
          r.auto.scanned += Math.min(CHUNK, opts.auto.items.length - c);
          await new Promise((r2) => setTimeout(r2, 120));
        }
        const picks = [];
        const scan = [];
        for (const [id, b] of books) {
          if (b.levels.length < 2) continue;
          const cheapest = b.levels[0].price;
          const next = b.levels.find((l) => l.price > cheapest)?.price;
          if (!next) continue;
          const spread = (next - 1 - cheapest) / cheapest * 100;
          scan.push({ item: id, cheapest, next, listings: b.total, spread: Math.round(spread * 10) / 10 });
          if (cheapest <= (opts.auto.maxBuy ?? Infinity) && spread >= marginPct)
            picks.push({ item: id, cheapest, next, spread });
        }
        scan.sort((a, b) => b.spread - a.spread);
        picks.sort((a, b) => b.spread - a.spread);
        r.auto.scan = scan;             // full recommendation list for the dashboard
        r.auto.sellRecs = (this.connection?.inventory || [])
          .filter((st) => books.get(st.item)?.levels?.length)
          .map((st) => ({ item: st.item, count: st.count, price: books.get(st.item).levels[0].price }));

        // งบซื้อต่อรอบ — ระบบกระจายต่อสินค้าที่เลือก (server reject เองถ้าเงินไม่พอ)
        const maxItems = opts.auto.maxItems ?? 20;
        const chosen = picks.slice(0, maxItems);
        const budget = opts.auto.budget ?? 30000;
        const perPick = Math.max(1, Math.floor(budget / Math.max(1, chosen.length)));
        r.auto.budget = budget;
        for (const p of chosen) {
          const lvlQty = books.get(p.item)?.levels[0]?.qty ?? 1;
          p.qty = Math.max(1, Math.min(lvlQty, Math.floor(perPick / p.cheapest), 60));
        }
        r.auto.picks = chosen;
        this.log(`[auto] งบซื้อ ${budget.toLocaleString()} koen (~${perPick.toLocaleString()}/สินค้า)`);
        this.log(`[auto] สแกน ${r.auto.scanned} สินค้า → เลือก ${chosen.length} ตัว: ` +
          (chosen.map((p) => `${p.item}×${p.qty}(${p.spread.toFixed(0)}%)`).join(', ') || 'ไม่มี'));
        // feed picks into the normal trade loop (re-checks live prices before buying)
        opts.buyRules = (opts.buyRules || []).concat(
          chosen.map((p) => ({ item: p.item, qty: p.qty, maxBuy: Math.ceil(p.cheapest * 1.03), profitPct: 0 })));

        // auto-sell: list every marketable item in inventory at the cheapest level
        if (opts.auto.sellInv) {
          r.autoSell = [];
          const vsMode = opts.auto.vendorSell; // true|'nomarket' = ขาย NPC เฉพาะของที่ไม่มีตลาด, 'all' = ขาย NPC ทุกชิ้น
          const npcT = vsMode ? await this.npcPriceTable() : null;
          const vendorBatch = [];
          for (const st of this.connection?.inventory || []) {
            stop();
            if (pendingItems.has(st.item)) { r.autoSell.push({ item: st.item, count: st.count, error: 'คำสั่งซื้อค้าง' }); continue; }
            const b = books.get(st.item);
            const useVendor = npcT && (vsMode === 'all' || !b?.levels?.length);
            if (useVendor) {
              const unit = vendorUnitPrice(npcT, st.item);
              if (unit <= 0) { r.autoSell.push({ item: st.item, count: st.count, error: 'NPC ไม่รับ' }); continue; }
              vendorBatch.push({ instId: st.instanceId, qty: st.count, expectedKoen: unit * st.count, item: st.item });
              continue;
            }
            if (!b?.levels?.length) { r.autoSell.push({ item: st.item, count: st.count, error: 'ไม่มีตลาด' }); continue; }
            const mktLow = b.levels[0].price;
            const refS = this._npcTable?.get(st.item)?.ref;
            const price = Math.max(1, Math.min(mktLow - (opts.auto.sellUnder ?? 0), refS ? Math.floor(refS * 0.9) : Infinity));
            try {
              if (st.count > 1) {
                checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL_STACK,
                  marketSellStackPayload(st.instanceId, st.item, st.count, price, st.count, 1, st.dur || 0, refS || 0, st.col !== undefined ? { c: st.col, r: st.row } : undefined)));
              } else {
                checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL,
                  marketSellPayload([st], st.item, price, st.dur || 0, refS || 0)));
              }
              r.autoSell.push({ item: st.item, count: st.count, price });
              this.log(`[auto-sell] item=${itemLabel(st.item)}×${st.count} @${price}`);
            } catch (e) { r.autoSell.push({ item: st.item, count: st.count, error: e.message.slice(0, 40) }); this.log(`[auto-sell] item=${itemLabel(st.item)}: ${e.message}`); }
          }
          // vendor batch — ขาย NPC รวมทีเดียว (chunk ละ 20 ชิ้น เหมือน pcap)
          for (let i = 0; i < vendorBatch.length; i += 20) {
            stop();
            const chunk = vendorBatch.slice(i, i + 20);
            try {
              const { paid } = decodeVendorSell(await this.requestWithReconnect(CMD.CONTACT_BUY,
                vendorSellPayload(chunk.map(({ instId, qty, expectedKoen }) => ({ instId, qty, expectedKoen })))));
              for (const x of chunk) r.autoSell.push({ item: x.item, count: x.qty, vendor: true });
              this.log(`[vendor-sell] ${chunk.length} ชิ้น → +${paid} koen`);
            } catch (e) { for (const x of chunk) r.autoSell.push({ item: x.item, count: x.qty, error: e.message.slice(0, 40) }); this.log(`[vendor-sell] batch: ${e.message}`); }
          }
        }
      }

      // auto-trade: opts.buyRules = [{item, label?, maxBuy, qty, profitPct?}]
      // per item: LIST (non-fungible) or BOOK (fungible) → spread check → buy → relist
      if (opts.buyRules?.length && !r.contacts?.skip) {
        r.market = [];
        const marginDflt = opts.marginPct ?? 10;
        const sellUnder = opts.sellUnder ?? 1;
        const seenIds = new Set();
        const spendCap = opts.auto?.budget ?? Infinity;
        let totalSpent = 0;
        for (const rule of opts.buyRules) {
          stop();
          rule.item = Number(rule.item);
          const marginPct = rule.profitPct ?? marginDflt;
          let bought = 0, sold = 0, spent = 0, expect = 0;
          try {
            const resellFresh = async (pushMark, sellAt, mktLow) => {
              await new Promise((r2) => setTimeout(r2, 1200));
              try { await claimBox(3); } catch {}
              await settleMarket();
              // instId จริง: จาก push (ของเพิ่งซื้อ op=1/3) + inventory (ของ settle แล้วจากรอบก่อน)
              const fresh = collectPushes(pushMark, rule.item)
                .concat((this.connection?.inventory || []).filter((x) => x.item === rule.item))
                .filter((x) => !seenIds.has(String(x.instanceId)) && !pendingItems.has(x.item));
              for (const x of fresh) {
                const k = String(x.instanceId);
                if (seenIds.has(k)) continue;
                seenIds.add(k);
                try {
                  checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL, marketSellPayload([x], rule.item, sellAt, x.dur || 0, this._npcTable?.get(rule.item)?.ref || 0)));
                  sold++;
                  this.log(`[trade] resold item=${itemLabel(rule.item)} inst=${x.instanceId} @${sellAt}`);
                } catch (e) { this.log(`[trade] resell item=${itemLabel(rule.item)}: ${e.message}`); }
              }
              return fresh.length;
            };
            const listings = decodeMarketListings(await this.requestWithReconnect(CMD.MARKET_LIST, marketListPayload(rule.item)))
              .filter((l) => l.item === rule.item)
              .sort((a, b) => a.price - b.price);
            if (listings.length) {
              // non-fungible path: buy cheapest listing → relist instance
              for (let i = 0; i < (rule.qty ?? 1); i++) {
                const ls = i ? decodeMarketListings(await this.requestWithReconnect(CMD.MARKET_LIST, marketListPayload(rule.item)))
                  .filter((l) => l.item === rule.item).sort((a, b) => a.price - b.price) : listings;
                const cheapest = ls[0];
                const nextLevel = ls.find((l) => l.price > cheapest?.price)?.price;
                if (!cheapest || !nextLevel) { if (!i) this.log(`[trade] item=${itemLabel(rule.item)}: ไม่มีของขาย/มีราคาเดียว — ข้าม`); break; }
                if (cheapest.price > (rule.maxBuy ?? Infinity)) {
                  this.log(`[trade] item=${itemLabel(rule.item)}: ถูกสุด ${cheapest.price} > maxBuy ${rule.maxBuy} — ข้าม`);
                  break;
                }
                const sellAt = nextLevel - sellUnder;
                if ((sellAt - cheapest.price) / cheapest.price * 100 < marginPct) {
                  this.log(`[trade] item=${itemLabel(rule.item)}: spread ${cheapest.price}→${nextLevel} < ${marginPct}% — ข้าม (ไม่กำไร)`);
                  break;
                }
                if (totalSpent + cheapest.price > spendCap) { this.log(`[trade] item=${itemLabel(rule.item)}: ถึงงบซื้อแล้ว — หยุด`); break; }
          const pushMark = (this.allPushes || this.connection.pushes).length;
                await this.requestWithReconnect(CMD.MARKET_BUY, marketBuyPayload(cheapest.orderId, cheapest.item));
                bought++; spent += cheapest.price; totalSpent += cheapest.price; expect += sellAt;
                this.log(`[trade] bought item=${itemLabel(rule.item)} @${cheapest.price} (next=${nextLevel}, sell@${sellAt})`);
                if (!(await resellFresh(pushMark, sellAt, nextLevel))) this.log(`[trade] item=${itemLabel(rule.item)}: ซื้อแล้วแต่ไม่เห็น instanceId ใน push`);
              }
            } else {
              // fungible path: buy qty units at the cheapest price level → resell stack
              const book = decodeOrderBook(await this.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(rule.item)))
                .filter((l) => l.item === rule.item).sort((a, b) => a.price - b.price);
              const cheapest = book[0]?.price;
              const nextLevel = book.find((l) => l.price > cheapest)?.price;
              if (!cheapest || !nextLevel) {
                this.log(`[trade] item=${itemLabel(rule.item)}: ไม่มีในตลาด/มีราคาเดียว — ข้าม`);
              } else if (cheapest > (rule.maxBuy ?? Infinity)) {
                this.log(`[trade] item=${itemLabel(rule.item)}: ถูกสุด ${cheapest} > maxBuy ${rule.maxBuy} — ข้าม`);
              } else {
                const sellAt = nextLevel - sellUnder;
                const qty = rule.qty ?? 1;
                if ((sellAt - cheapest) / cheapest * 100 < marginPct) {
                  this.log(`[trade] item=${itemLabel(rule.item)}: spread ${cheapest}→${nextLevel} < ${marginPct}% — ข้าม (ไม่กำไร)`);
                } else if (totalSpent + cheapest * qty > spendCap) {
                  this.log(`[trade] item=${itemLabel(rule.item)}: ถึงงบซื้อแล้ว — ข้าม`);
                } else {
                  const pushMark = (this.allPushes || this.connection.pushes).length;
                  const res = decodeBuyStackRes(await this.requestWithReconnect(CMD.MARKET_BUY_STACK,
                    marketBuyStackPayload(rule.item, qty, cheapest + 1)));
                  const got = res.bought || qty;
                  const paid = res.paid ? res.paid * got : cheapest * got;
                  bought += got; spent += paid; totalSpent += paid; expect += sellAt * got;
                  this.log(`[trade] bought item=${itemLabel(rule.item)} ×${got} @${res.paid || cheapest} (next=${nextLevel}, sell@${sellAt})`);
                  if (!(await resellFresh(pushMark, sellAt, nextLevel))) this.log(`[trade] item=${itemLabel(rule.item)}: ซื้อแล้วแต่ไม่เห็น instanceId ใน push`);
                }
              }
            }
            r.market.push({ item: rule.item, bought, sold, spent: spent || undefined, expect: expect || undefined, skipped: bought ? undefined : 'no profit' });
          } catch (e) {
            this.log(`[trade] item=${itemLabel(rule.item)}: ${e.message}`);
            r.market.push({ item: rule.item, bought, sold, spent: spent || undefined, expect: expect || undefined, error: e.message });
          }
        }
      }

      // market sells: opts.sellRules = [{item, price, qty}] — sell own inventory stacks
      if (opts.sellRules?.length && !r.contacts?.skip) {
        r.sell = [];
        for (const rule of opts.sellRules) {
          stop();
          try {
            const mine = (this.connection?.inventory || []).filter((i) => i.item === Number(rule.item));
            if (!mine.length) {
              this.log(`[market] sell item=${itemLabel(rule.item)}: ไม่มีในคลัง`);
              r.sell.push({ item: rule.item, listed: 0, skipped: 'not in inventory' });
              continue;
            }
            let remaining = rule.qty ?? 1, listed = 0;
            let mktLow = rule.price;
            try {
              const lv = decodeOrderBook(await this.requestWithReconnect(CMD.MARKET_BOOK, marketBookPayload(Number(rule.item))))
                .filter((l) => l.item === Number(rule.item)).sort((a, b) => a.price - b.price);
              if (lv[0]) mktLow = lv[0].price;
            } catch {}
            if (mine.some((i) => i.count > 1)) {
              // stackable item → sell N units per stack via MARKET_SELL_STACK
              let idx = 0;
              for (const st of mine) {
                if (remaining <= 0) break;
                const n = Math.min(st.count, remaining);
                idx++;
                checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL_STACK,
                  marketSellStackPayload(st.instanceId, Number(rule.item), n, rule.price, st.count, idx, st.dur || 0, this._npcTable?.get(Number(rule.item))?.ref || 0, st.col !== undefined ? { c: st.col, r: st.row } : undefined)));
                remaining -= n; listed += n;
                this.log(`[market] listed ${n}x item=${itemLabel(rule.item)} @${rule.price}`);
              }
            } else {
              const take = mine.slice(0, remaining);
              checkSellRes(await this.requestWithReconnect(CMD.MARKET_SELL,
                marketSellPayload(take, Number(rule.item), rule.price, take[0]?.dur || 0, this._npcTable?.get(Number(rule.item))?.ref || 0)));
              listed = take.length;
              this.log(`[market] listed ${take.length}x item=${itemLabel(rule.item)} @${rule.price}`);
            }
            r.sell.push({ item: rule.item, listed, price: rule.price });
          } catch (e) {
            this.log(`[market] sell item=${itemLabel(rule.item)}: ${e.message}`);
            r.sell.push({ item: rule.item, error: e.message });
          }
        }
      }

      // custom RPC hooks (market etc.)
      if (opts.afterLobby) await opts.afterLobby(this.connection, r);

      this.connection.close();
      r.logoutConfirmed = await this.logout(game).catch(() => false);
      this.log(`[logout] confirmed=${r.logoutConfirmed}`);
      return r;
    } catch (e) {
      r.error = e.message;
      r.stopped = !!e.stopped;
      try { this.connection?.close(); } catch {}
      this.log(e.stopped ? `[stop] ${email}: หยุดตามคำสั่ง` : `[fail] ${email}: ${e.message}`);
      return r;
    }
  }
}

// --- CLI ---
function parseCsv(path) {
  const text = fs.readFileSync(path, 'utf8');
  if (text.trimStart().startsWith('[')) {
    return JSON.parse(text).filter((a) => a.email && a.password);
  }
  return text.split(/\r?\n/)
    .map((l) => l.trim()).filter(Boolean)
    .map((l) => { const [email, password] = l.split(/[,;\t]/); return { email: email?.trim(), password: password?.trim() }; })
    .filter((a) => a.email && a.password);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const getArg = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : null; };
  const captcha = getArg('ticket') ? { ret: 0, ticket: getArg('ticket'), randstr: getArg('randstr') } : null;
  const client = new ArenaClient();
  if (args.includes('--debug')) client.debug = true;

  if (cmd === 'probe' || cmd === 'run' || cmd === 'buy') {
    const [email, password] = args;
    if (!email || !password) { console.error('usage: probe|run <email> <pass> | buy <email> <pass> <item> [maxPrice] [qty]'); process.exit(1); }
    const opts = { checkin: cmd === 'run' };
    if (cmd === 'buy') {
      const item = Number(args[2]);
      if (!item) { console.error('buy: need numeric item type id'); process.exit(1); }
      opts.buyRules = [{ item, maxBuy: args[3] ? Number(args[3]) : Infinity, qty: args[4] ? Number(args[4]) : 1 }];
    }
    const rulesFile = getArg('buyrules');
    if (rulesFile) opts.buyRules = JSON.parse(fs.readFileSync(rulesFile, 'utf8'));
    const r = await client.run(email, password, captcha, opts);
    console.log(JSON.stringify(r, null, 2));
    closeCaptcha();
    process.exit(r.error ? 1 : 0);
  }

  if (cmd === 'lobby') {
    // reuse saved game login to test lobby without captcha: node bot/arena.mjs lobby [--debug]
    const game = JSON.parse(fs.readFileSync('bot/last-game.json', 'utf8'));
    client.debug = args.includes('--debug');
    await client.openLobby(game);
    console.log('[lobby] connected + gameplay ready');
    const status = await client.connection.request(CMD.CHECKIN_STATUS, Buffer.alloc(0), 180000);
    console.log('[checkin]', JSON.stringify(decodeCheckin(status)));
    client.connection.close();
    return;
  }

  if (cmd === 'batch') {
    const [csv] = args;
    const limit = Number(getArg('limit') ?? 9999);
    const delay = Number(getArg('delay') ?? 3000);
    const rulesFile = getArg('buyrules');
    const buyRules = rulesFile ? JSON.parse(fs.readFileSync(rulesFile, 'utf8')) : null;
    const accounts = parseCsv(csv).slice(0, limit);
    const results = {};
    for (let i = 0; i < accounts.length; i++) {
      const a = accounts[i];
      console.log(`\n=== [${i + 1}/${accounts.length}] ${a.email} ===`);
      results[a.email] = await client.run(a.email, a.password, captcha, { buyRules });
      if (i < accounts.length - 1) await sleep(delay);
    }
    fs.writeFileSync('bot/arena-results.json', JSON.stringify(results, null, 2));
    console.log('\nsaved → bot/arena-results.json');
    closeCaptcha();
    return;
  }

  console.error('usage: arena.mjs probe|run|batch …');
  process.exit(1);
}

if (process.argv[1]?.endsWith('arena.mjs')) main().catch((e) => { console.error(e); process.exit(1); });

export { CMD, decodeMarketListings, decodePushItems, decodeOrderBook, decodeInventory, decodeBatchBook, decodeMailList, decodeMailClaim, decodeOrderPush, decodeBuyStackRes, decodeContactList, decodeContactShop, decodeContactDetail, decodeContactBuy, decodeMyOrders, decodeMySales, quotePayload, decodeQuote, quickBuyPayload, listingFee, checkSellRes, marketListPayload, marketBuyPayload, marketBuyStackPayload, marketBookPayload, marketBatchBookPayload, marketSellPayload, marketSellStackPayload, contactShopPayload, contactDetailPayload, contactBuyPayload, contactExchangePayload, stashArrangePayload, decodeContactExchange, vendorSellPayload, decodeVendorSell, decodeNpcPriceTable, vendorUnitPrice, contactGiftPayload, decodeContactGift, MARKET_KIND };
