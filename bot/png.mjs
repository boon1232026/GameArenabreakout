// Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced) using node:zlib.
import { inflateSync } from 'node:zlib';

const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function decodePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIG)) throw new Error('not a png');
  let offset = 8;
  let width = 0, height = 0, bitDepth = 8, colorType = 6, interlace = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (bitDepth !== 8 || interlace !== 0) throw new Error(`unsupported png: depth=${bitDepth} interlace=${interlace}`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels || colorType === 3) throw new Error(`unsupported colorType ${colorType}`);

  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(height * stride);
  const bpp = channels;
  let inPos = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[inPos++];
    const row = raw.subarray(inPos, inPos + stride);
    const prev = y === 0 ? null : out.subarray((y - 1) * stride, y * stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 0xff;
    }
    inPos += stride;
  }
  return { width, height, channels, data: out };
}

// mean absolute diff of a region against a template image (same size), 0..255
export function regionDiff(img, tpl, x, y) {
  if (img.width < x + tpl.width || img.height < y + tpl.height) return 255;
  const c = Math.min(img.channels, tpl.channels);
  let sum = 0, n = 0;
  for (let dy = 0; dy < tpl.height; dy += 2) {
    for (let dx = 0; dx < tpl.width; dx += 2) {
      const i = ((y + dy) * img.width + (x + dx)) * img.channels;
      const t = (dy * tpl.width + dx) * tpl.channels;
      for (let k = 0; k < c - 1; k++) sum += Math.abs(img.data[i + k] - tpl.data[t + k]);
      n += c - 1;
    }
  }
  return n ? sum / n : 255;
}

// slide a small template over img within a search box; returns best {x,y,diff}
export function matchTemplate(img, tpl, box = null) {
  const [x0, y0, x1, y1] = box || [0, 0, img.width - tpl.width, img.height - tpl.height];
  let best = { x: -1, y: -1, diff: 255 };
  for (let y = y0; y <= y1; y += 2) {
    for (let x = x0; x <= x1; x += 2) {
      const diff = regionDiff(img, tpl, x, y);
      if (diff < best.diff) best = { x, y, diff };
      if (best.diff < 8) return best;
    }
  }
  return best;
}

export function avgColor(img, x, y, w, h) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let dy = y; dy < Math.min(y + h, img.height); dy++) {
    for (let dx = x; dx < Math.min(x + w, img.width); dx++) {
      const i = (dy * img.width + dx) * img.channels;
      r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2];
      n++;
    }
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}
