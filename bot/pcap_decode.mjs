// pcap → TGCP frame dump for prod-lobby.arenabreakout.com:20001
// usage: node bot/pcap_decode.mjs <capture.pcap> [--hex] [--fields]
//
// Captures come from PCAPdroid (no root) or tcpdump. The lobby protocol is
// raw TCP; the session key travels inside the cmd-4098 handshake reply, so
// bodies are decrypted offline exactly like the live client does.
import fs from 'node:fs';
import * as Wire from './wire.mjs';

const PORT = 20001;
const args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const opts = new Set(process.argv.slice(2).filter(a => a.startsWith('--')));
const file = args[0];
const showHex = opts.has('--hex');
const showFields = opts.has('--fields');

// ---------- pcap parsing ----------
function parsePcap(buf) {
  if (buf.length < 24) throw new Error('too short for pcap');
  const magic = buf.readUInt32LE(0);
  let le;
  if (magic === 0xa1b2c3d4) le = true;
  else if (magic === 0xd4c3b2a1) le = false;
  else if (magic === 0x0a0d0d0a) return parsePcapNg(buf);
  else throw new Error('not a pcap file');
  const u16 = (o) => le ? buf.readUInt16LE(o) : buf.readUInt16BE(o);
  const u32 = (o) => le ? buf.readUInt32LE(o) : buf.readUInt32BE(o);
  const linktype = u16(20);
  const packets = [];
  let off = 24;
  while (off + 16 <= buf.length) {
    const caplen = u32(off + 8);
    packets.push({ ts: u32(off) + u32(off + 4) / 1e6, data: buf.subarray(off + 16, off + 16 + caplen) });
    off += 16 + caplen;
  }
  return { linktype, packets };
}

function parsePcapNg(buf) {
  const packets = [];
  let linktype = 1;
  let off = 0;
  while (off + 12 <= buf.length) {
    const type = buf.readUInt32LE(off);
    const len = buf.readUInt32LE(off + 4);
    if (len < 12 || off + len > buf.length) break;
    const body = buf.subarray(off + 8, off + len - 4);
    if (type === 1) linktype = body.readUInt16LE(0);                 // IDB
    if (type === 6) {                                                // EPB
      const caplen = body.readUInt32LE(8);
      const ts = (body.readUInt32LE(4) * 4294967296 + body.readUInt32LE(8)) / 1e6;
      packets.push({ ts, data: body.subarray(20, 20 + caplen) });
    }
    if (type === 3 && body.length >= 20) {                           // SPB
      packets.push({ ts: 0, data: body.subarray(0, Math.min(body.length, body.readUInt32LE(0))) });
    }
    off += len;
  }
  return { linktype, packets };
}

// strip link/net/transport headers → {srcPort,dstPort,seq,payload}
function dissect(frame, linktype) {
  let ip;
  if (linktype === 1) ip = frame.subarray(14);                     // Ethernet
  else if (linktype === 101 || linktype === 228) ip = frame;       // RAW_IP
  else if (linktype === 113) ip = frame.subarray(16);              // Linux SLL
  else if (linktype === 276) ip = frame.subarray(20);              // Linux SLL2
  else return null;
  if (ip.length < 20 || (ip[0] >> 4) !== 4 || ip[9] !== 6) return null;
  const ihl = (ip[0] & 15) * 4;
  const tcp = ip.subarray(ihl);
  if (tcp.length < 20) return null;
  const doff = (tcp[12] >> 4) * 4;
  return {
    srcPort: tcp.readUInt16BE(0), dstPort: tcp.readUInt16BE(2),
    seq: tcp.readUInt32BE(4), payload: tcp.subarray(doff),
  };
}

// ---------- TCP stream reassembly (keep timestamp of first contributing pkt) ----------
function reassemble(segments) {
  segments.sort((a, b) => a.seq - b.seq || a.payload.length - b.payload.length);
  const out = [];
  let expect = null, baseTs = 0;
  for (const s of segments) {
    if (!s.payload.length) continue;
    if (expect === null) { out.push({ at: s.ts, data: s.payload }); expect = s.seq + s.payload.length; baseTs = s.ts; continue; }
    if (s.seq <= expect) {
      const skip = expect - s.seq;
      if (skip < s.payload.length) out.push({ at: s.ts, data: s.payload.subarray(skip) });
      expect = Math.max(expect, s.seq + s.payload.length);
    } else break; // gap — missing segment
  }
  return out;
}

// ---------- frame decoding ----------
const CMD = {
  4097: 'HANDSHAKE_REQ', 4098: 'HANDSHAKE_RES', 8193: 'AUTH_REQ', 8194: 'AUTH_RES',
  24578: 'LOGIN_DONE', 16403: 'GAMEPLAY', 36865: 'KEEPALIVE',
  20481: 'CLOSE_REQ', 20482: 'SESSION_CLOSED',
};
const GMSG = {
  0x8000001: 'GAMEPLAY_LOGIN', 0x34000110: 'LOBBY_READY', 0xb000001: 'ACTIVITY_CATALOG',
  0x8010558: 'ENTRY_REWARD_CLAIM', 0x8010559: 'CHECKIN_STATUS', 0x801055a: 'CHECKIN_CLAIM',
  0x8f20020: 'MARKET_SELL', 0x8f20028: 'MARKET_BUY', 0x8f20029: 'MARKET_LIST',
  0x8f20032: 'MARKET_BOOK', 0x8f20034: 'BATCH_BOOK', 0x8f20040: 'SELL_STACK',
  0x8f20037: 'ORDER_PUSH', 0x8f20022: 'MY_ORDERS', 0x8f20030: 'MY_ORDERS_DETAIL',
  0x8f20033: 'ORDER_DETAIL', 0x8f20031: 'BATCH_REF_VALUE', 0x8f20017: 'SELL_PRICE_CHECK',
  0x1d000011: 'MAIL_LIST', 0x1d000012: 'MAIL_READ', 0x8010673: 'MAIL_CLAIM',
  0x8100001: 'INV_PUSH', 0x29000003: 'NOTIFY_PUSH',
};

let sessionKey = null;

function decodeBody(frame) {
  let body = frame.body;
  if (body.length && sessionKey) {
    try { body = Wire.decrypt(body, sessionKey); } catch { return { body, note: 'decrypt-fail' }; }
  }
  if (frame.extra.length && frame.extra[0] === 1 && body.length) {
    try { body = Wire.lz4(body); } catch { return { body, note: 'lz4-fail' }; }
  }
  return { body };
}

function describeGameplay(dir, body) {
  if (dir === 'C→S') {
    // sendGameplay header: seq@0 len@4 msg@8 serial@28 u64@30 ctr@38 0xabab@42
    if (body.length >= 44 && body[42] === 0xab && body[43] === 0xab) {
      const msg = body.readUInt32BE(8);
      const serial = body.readUInt16BE(28);
      const req = body.subarray(44);
      return ` msg=0x${msg.toString(16)}(${GMSG[msg] || '?'}) serial=${serial} req=${req.length}B`;
    }
    return ` (gp hdr?) len=${body.length}`;
  }
  // S→C reply: total@0 msg@4 result@8 serial@24 0xabab@38
  if (body.length >= 40 && body[38] === 0xab && body[39] === 0xab) {
    const msg = body.readInt32BE(4);
    const result = body.readInt32BE(8);
    const serial = body.readUInt16BE(24);
    const payload = body.subarray(40);
    return ` msg=0x${(msg >>> 0).toString(16)}(${GMSG[msg >>> 0] || '?'}) serial=${serial} result=${result} res=${payload.length}B`;
  }
  return ` (push?) len=${body.length}`;
}

function dump(dir, segs) {
  const data = Buffer.concat(segs.map(s => s.data));
  const rd = new Wire.FrameReader();
  let frames;
  try { frames = rd.push(data); } catch (e) { console.log(`# ${dir}: parse fail ${e.message}`); return; }
  for (const f of frames) {
    const cname = CMD[f.command] || `cmd=0x${f.command.toString(16)}`;
    if (f.command === 4098 && f.extra.length === 27 && f.extra[0] === 2)
      sessionKey = Buffer.from(f.extra.subarray(2, 18));
    const { body, note } = decodeBody(f);
    let line = `${dir} ${cname} seq=${f.sequence} body=${body.length}B${note ? ' ' + note : ''}`;
    if (f.command === 16403) line += describeGameplay(dir, body);
    console.log(line);
    if (showHex && body.length) console.log('   hex', body.subarray(0, Number(process.env.HEX_LIMIT) || 128).toString('hex'));
    if (showFields && body.length > 44 && f.command === 16403) {
      try { console.log('   fields', JSON.stringify(Wire.fields(body.subarray(dir === 'C→S' ? 44 : 40))).slice(0, 500)); }
      catch {}
    }
  }
}

// ---------- main ----------
if (!file) { console.error('usage: node pcap_decode.mjs <capture.pcap> [--hex] [--fields]'); process.exit(1); }
const buf = fs.readFileSync(file);
const { linktype, packets } = parsePcap(buf);
console.log(`# linktype=${linktype} packets=${packets.length}`);
const c2s = [], s2c = [];
packets.forEach((p, i) => {
  const d = dissect(p.data, linktype);
  if (!d || !d.payload.length) return;
  if (d.dstPort === PORT) c2s.push({ ...d, ts: p.ts, i });
  else if (d.srcPort === PORT) s2c.push({ ...d, ts: p.ts, i });
});
console.log(`# lobby segments: C→S=${c2s.length} S→C=${s2c.length}`);
if (!c2s.length && !s2c.length) { console.log('# ไม่เจอ traffic port', PORT); process.exit(1); }

// a capture may contain several TCP connections (reconnect/resume) — split by
// the client's ephemeral port so each stream reassembles cleanly
function splitConns(cSegs, sSegs) {
  const ports = [...new Set(cSegs.map(s => s.srcPort))].sort(
    (a, b) => cSegs.findIndex(s => s.srcPort === a) - cSegs.findIndex(s => s.srcPort === b));
  return ports.map(port => ({
    c: cSegs.filter(s => s.srcPort === port),
    s: sSegs.filter(s => s.dstPort === port),
  }));
}

const conns = splitConns(c2s, s2c);
for (const conn of conns) {
  if (conns.length > 1) console.log(`# --- connection client-port=${conn.c[0]?.srcPort ?? conn.s[0]?.dstPort} ---`);
  // decode server side first — it carries the session key
  sessionKey = null;
  dump('S→C', reassemble(conn.s));
  console.log('');
  dump('C→S', reassemble(conn.c));
}
