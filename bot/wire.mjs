// TGCP wire protocol codec — ported from com.arena.reward.Wire (decompiled)
import crypto from 'node:crypto';

const IV = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
export const MAX = 0x400000;

export const utf8 = (s) => Buffer.from(String(s), 'utf8');
export const hex = (s) => Buffer.from(s, 'hex');
export const concat = (...parts) => Buffer.concat(parts.filter(Boolean));
export const md5 = (s) => crypto.createHash('md5').update(utf8(s)).digest('hex');

// --- protobuf varint ---
export function varint(v) {
  let n = BigInt.asUintN(64, BigInt(v));
  const out = [];
  do {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if (n !== 0n) b |= 0x80;
    out.push(b);
  } while (n !== 0n);
  return Buffer.from(out);
}

function readVarint(buf, pos) {
  let v = 0n;
  for (let i = 0; i < 70; i += 7) {
    if (pos[0] >= buf.length) throw new Error('Truncated protobuf varint');
    const b = buf[pos[0]++];
    if (i === 63 && (b & 0xfe) !== 0) throw new Error('Oversized protobuf varint');
    v |= BigInt(b & 0x7f) << BigInt(i);
    if ((b & 0x80) === 0) return v;
  }
  throw new Error('Invalid protobuf varint');
}

export function integer(field, value) {
  return concat(varint(BigInt(field) << 3n), varint(value));
}

export function blob(field, data) {
  const b = typeof data === 'string' ? utf8(data) : data;
  return concat(varint((BigInt(field) << 3n) | 2n), varint(b.length), b);
}

export function fields(buf) {
  if (buf.length > 0x1000000) throw new Error('Oversized protobuf');
  const out = [];
  const pos = [0];
  while (pos[0] < buf.length) {
    const tag = readVarint(buf, pos);
    const number = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (number <= 0) throw new Error('Invalid protobuf field');
    if (wire === 0) {
      out.push({ number, wire, value: readVarint(buf, pos), bytes: null });
      continue;
    }
    const len = wire === 2 ? Number(readVarint(buf, pos)) : wire === 1 ? 8 : wire === 5 ? 4 : -1;
    if (len < 0 || len > buf.length - pos[0]) throw new Error('Invalid protobuf length');
    out.push({ number, wire, value: 0n, bytes: buf.subarray(pos[0], pos[0] + len) });
    pos[0] += len;
  }
  return out;
}

export function number(fieldList, n, def = 0n) {
  for (const f of fieldList) if (f.number === n && f.wire === 0) return f.value;
  return def;
}

export function bytes(fieldList, n) {
  for (const f of fieldList) if (f.number === n && f.wire === 2) return f.bytes;
  return Buffer.alloc(0);
}

// --- AES-128-CBC with tsf4g padding ---
export function encrypt(body, key) {
  if (key.length !== 16) throw new Error('Invalid session key');
  let block = 16;
  const rem = body.length % 16;
  if (rem > 10) block = 32;
  const pad = block - rem;
  const buf = Buffer.concat([body, Buffer.alloc(pad)]);
  crypto.randomFillSync(buf.subarray(body.length, buf.length - 6));
  Buffer.from('tsf4g', 'utf8').copy(buf, buf.length - 6);
  buf[buf.length - 1] = pad;
  const c = crypto.createCipheriv('aes-128-cbc', key, IV);
  c.setAutoPadding(false);
  return Buffer.concat([c.update(buf), c.final()]);
}

export function decrypt(body, key) {
  if (key.length !== 16 || body.length === 0 || body.length % 16 !== 0) {
    throw new Error('Invalid encrypted frame');
  }
  const d = crypto.createDecipheriv('aes-128-cbc', key, IV);
  d.setAutoPadding(false);
  const plain = Buffer.concat([d.update(body), d.final()]);
  const pad = plain[plain.length - 1];
  const tail = plain.subarray(plain.length - 6, plain.length - 1).toString('utf8');
  if (pad >= 6 && pad <= 21 && pad <= plain.length && tail === 'tsf4g') {
    let block = 16;
    const rem = (plain.length - pad) % 16;
    if (rem > 10) block = 32;
    if (pad === block - rem) return plain.subarray(0, plain.length - pad);
    throw new Error('Inconsistent TGCP padding');
  }
  throw new Error('Invalid TGCP padding');
}

// --- frame encode ---
export function encodeFrame({ command, sequence, flags = 0, extra = Buffer.alloc(0), body = Buffer.alloc(0) }) {
  const extraLen = extra.length + 21;
  if (body.length + extraLen > MAX) throw new Error('Oversized frame');
  const head = Buffer.alloc(21);
  head.writeUInt16BE(13158, 0);
  head.writeUInt16BE(11, 2);
  head.writeUInt16BE(11, 4);
  head.writeUInt16BE(command, 6);
  head.writeUInt8(flags, 8);
  head.writeUInt32BE(sequence, 9);
  head.writeUInt32BE(extraLen, 13);
  head.writeUInt32BE(body.length, 17);
  return Buffer.concat([head, extra, body]);
}

// incremental frame reader for socket data
export class FrameReader {
  constructor() { this.buf = Buffer.alloc(0); }
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames = [];
    while (true) {
      if (this.buf.length < 21) break;
      const magic = this.buf.readUInt16BE(0);
      const v1 = this.buf.readUInt16BE(2);
      const v2 = this.buf.readUInt16BE(4);
      if (magic !== 13158 || v1 !== 11 || v2 !== 11) throw new Error('Unsupported TGCP version');
      const command = this.buf.readUInt16BE(6);
      const flags = this.buf.readUInt8(8);
      const sequence = this.buf.readUInt32BE(9);
      const extraLen = this.buf.readUInt32BE(13);
      const bodyLen = this.buf.readUInt32BE(17);
      if (extraLen < 21 || bodyLen < 0 || extraLen > MAX || bodyLen > MAX - extraLen) {
        throw new Error('Invalid frame length');
      }
      const total = extraLen + bodyLen;
      if (this.buf.length < total) break;
      const extra = this.buf.subarray(21, extraLen);
      const body = this.buf.subarray(extraLen, total);
      this.buf = this.buf.subarray(total);
      frames.push({ command, sequence, flags, extra, body });
    }
    return frames;
  }
}

// --- LZ4 block decompress ---
export function lz4(src) {
  const out = [];
  let ip = 0;
  const copy = (arr) => { for (const b of arr) out.push(b); };
  while (ip < src.length) {
    const token = src[ip++];
    let litLen = token >>> 4;
    if (litLen === 15) {
      let s;
      do { s = src[ip++]; litLen += s; } while (s === 255);
    }
    if (litLen > src.length - ip) throw new Error('Invalid LZ4 literal');
    copy(src.subarray(ip, ip + litLen));
    ip += litLen;
    if (ip >= src.length) break;
    if (ip + 2 > src.length) throw new Error('Truncated LZ4 offset');
    const offset = src[ip] | (src[ip + 1] << 8);
    ip += 2;
    if (offset === 0 || offset > out.length) throw new Error('Invalid LZ4 offset');
    let matchLen = token & 0xf;
    if (matchLen === 15) {
      let s;
      do { s = src[ip++]; matchLen += s; } while (s === 255);
    }
    matchLen += 4;
    for (let i = 0; i < matchLen; i++) out.push(out[out.length - offset]);
  }
  return Buffer.from(out);
}
