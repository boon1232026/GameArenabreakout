// Port of com.arena.reward.SliderSolver + SliderFrame + SliderViewport
// from the decompiled Bm auto bot APK. Works on an ARGB int[] pixel array
// (same as Android Bitmap.getPixels). pixels[y*w+x] = 0xAARRGGBB.

function isBlue(n) {
  const r = (n >> 16) & 0xFF, g = (n >> 8) & 0xFF, b = n & 0xFF;
  return b > 160 && g > 65 && b > r + 70 && g > r + 35;
}

function gray(n) {
  return (((n >> 16) & 0xFF) * 299 + ((n >> 8) & 0xFF) * 587 + (n & 0xFF) * 114) / 1000;
}

class Box {
  constructor() { this.left = Infinity; this.right = 0; this.top = Infinity; this.bottom = 0; this.count = 0; }
  add(x, y) {
    if (x < this.left) this.left = x;
    if (x > this.right) this.right = x;
    if (y < this.top) this.top = y;
    if (y > this.bottom) this.bottom = y;
    this.count++;
  }
  width() { return this.right - this.left + 1; }
  height() { return this.bottom - this.top + 1; }
  x() { return (this.left + this.right) / 2; }
  y() { return (this.top + this.bottom) / 2; }
}

export class Move {
  constructor(fromX, fromY, toX, fingerprint, confidence, method, correlation = NaN,
              imageLeft = 0, imageTop = 0, imageRight = 0, imageBottom = 0, pieceWidth = 0) {
    this.fromX = fromX; this.fromY = fromY; this.toX = toX;
    this.fingerprint = fingerprint; this.confidence = confidence;
    this.method = method; this.correlation = correlation;
    this.imageLeft = imageLeft; this.imageTop = imageTop;
    this.imageRight = imageRight; this.imageBottom = imageBottom;
    this.pieceWidth = pieceWidth;
  }
  withImageBounds(l, t, r, b, pw) {
    return new Move(this.fromX, this.fromY, this.toX, this.fingerprint,
      this.confidence, this.method, this.correlation, l, t, r, b, pw);
  }
}

// integral image of gray values, stride w+1
function integralImage(px, w, h) {
  const stride = w + 1;
  const out = new Float64Array((h + 1) * stride);
  for (let y = 0; y < h; y++) {
    let acc = 0;
    const rowBase = y * stride, src = y * w;
    for (let x = 0; x < w; x++) {
      acc += gray(px[src + x]);
      out[rowBase + stride + x + 1] = out[rowBase + x + 1] + acc;
    }
  }
  return out;
}

function rectMean(ii, stride, x1, y1, x2, y2) {
  return (ii[y2 * stride + x2] - ii[y1 * stride + x2] - ii[y2 * stride + x1] + ii[y1 * stride + x1])
    / ((x2 - x1) * (y2 - y1));
}

// Scan for the dark gap box (the puzzle hole). Port of findContrast.
function findContrast(w, left, right, top, bottom, pieceW, step, ii, thumb, fp) {
  const stride = w + 1;
  const half = Math.round(0.78 * pieceW);      // n9: candidate half-window
  const rimW = Math.max(2, Math.round(0.18 * pieceW)); // n10: rim width
  const cands = [];
  for (let y = top + half; y < bottom - half; y += 2) {
    for (let x = Math.max(left + half, Math.round(thumb.x() + 0.85 * pieceW)); x < right - half; x += 2) {
      const inner = rectMean(ii, stride, x - step, y - step, x + step + 1, y + step + 1);
      if (inner > 105) continue;
      const lRim = rectMean(ii, stride, x - half, y - step, x - half + rimW, y + step + 1);
      const rRim = rectMean(ii, stride, x + half - rimW, y - step, x + half, y + step + 1);
      const tRim = rectMean(ii, stride, x - step, y - half, x + step + 1, y - half + rimW);
      const bRim = rectMean(ii, stride, x - step, y + half - rimW, x + step + 1, y + half);
      const d6 = Math.min(lRim, rRim) - inner;
      const d5 = Math.min(tRim, bRim) - inner;
      if (d6 < 18 || d5 < 10) continue;
      cands.push([d6 + d5 * 0.65, x, y, inner, Math.min(lRim, rRim)]);
    }
  }
  if (!cands.length) return null;
  cands.sort((a, b) => b[0] - a[0]);
  const best = cands[0];
  if (best[0] < 38) return null;
  // ambiguous: another strong candidate far from the best → bail
  for (const c of cands) {
    if (Math.hypot(c[1] - best[1], c[2] - best[2]) <= pieceW * 1.3) continue;
    if (c[0] > best[0] * 0.88) return null;
    break;
  }
  const bx = best[1] | 0, by = best[2] | 0;
  const mid = (best[3] + best[4]) * 0.5;
  // refine horizontal extent: walk out while the column strip stays darker than mid
  let xL = bx;
  while (xL > left && rectMean(ii, stride, xL - 1, by - 2, xL, by + 3) < mid) xL--;
  let xR = bx;
  while (xR < right - 1 && rectMean(ii, stride, xR + 1, by - 2, xR + 2, by + 3) < mid) xR++;
  const gapW = xR - xL;
  if (gapW < pieceW * 0.6 || gapW > pieceW * 1.35) return null;
  const cx = (xL + xR) / 2;
  if (cx - thumb.x() < pieceW * 0.6 || cx > right - pieceW * 0.35) return null;
  return new Move(thumb.x(), thumb.y(), cx, fp, best[0], 'contrast');
}

// Port of SliderSolver.solve — find the blue piece + the gap.
// returns Move or null. bl/template path omitted (contrast only) for now.
export function find(px, w, h) {
  if (w < 140 || h < 140 || !px || px.length !== w * h) return null;
  // flood fill blue components
  const visited = new Uint8Array(px.length);
  const stack = new Int32Array(px.length);
  const boxes = [];
  for (let i = 0; i < px.length; i++) {
    if (visited[i] || !isBlue(px[i])) continue;
    const box = new Box();
    let size = 0;
    stack[size++] = i; visited[i] = 1;
    for (let j = 0; j < size; j++) {
      const idx = stack[j];
      const x = idx % w, y = (idx / w) | 0;
      box.add(x, y);
      const l = x > 0 ? idx - 1 : -1;
      const r = x + 1 < w ? idx + 1 : -1;
      const u = y > 0 ? idx - w : -1;
      const d = y + 1 < h ? idx + w : -1;
      for (const q of [l, r, u, d]) {
        if (q >= 0 && !visited[q] && isBlue(px[q])) {
          visited[q] = 1; stack[size++] = q;
        }
      }
    }
    if (box.count > 30) boxes.push(box);
  }
  // widest wide-ish component = the "track" (the piece highlight region)
  let track = null;
  for (const b of boxes) {
    if (!(b.width() > Math.max(80, w * 0.15))) continue;
    if (b.width() > b.height() * 3) continue;
    if (b.height() <= 8) continue;
    if (!track || b.width() > track.width()) track = b;
  }
  if (!track) return null;
  // small-ish component well below the track, near its left = the thumb
  let thumb = null;
  for (const b of boxes) {
    if (!(b.top > track.bottom + track.width() * 0.35)) continue;
    if (!(b.width() > track.width() * 0.13 && b.width() < track.width() * 0.28)) continue;
    if (!(b.height() > b.width() * 0.3 && b.height() < b.width() * 0.8)) continue;
    if (!(b.x() < track.left + track.width() * 0.35)) continue;
    if (!thumb || b.top < thumb.top) thumb = b;
  }
  if (!thumb) return null;
  const left = track.left, right = track.right + 1;
  const top = track.bottom + 1;
  const bottom = thumb.top - Math.max(3, Math.round(track.width() * 0.02));
  const pieceW = Math.round(track.width() * 0.17);
  const step = Math.max(4, Math.round(pieceW * 0.3));
  const regionH = bottom - top;
  if (!(regionH >= pieceW * 2 && regionH <= track.width() * 0.85 && pieceW >= 15)) return null;
  const ii = integralImage(px, w, h);
  // FNV-1a fingerprint over the scan region (64-bit, matches Java long overflow)
  let fp = BigInt.asIntN(64, -3750763034362895579n);
  for (let y = top; y < bottom; y += 3) {
    for (let x = left; x < right; x += 3) {
      fp = BigInt.asIntN(64, (BigInt(px[y * w + x] & 0xFFFFFF) ^ fp) * 1099511628211n);
    }
  }
  const mv = findContrast(w, left, right, top, bottom, pieceW, step, ii, thumb, fp);
  return mv ? mv.withImageBounds(left, top, right, bottom, pieceW) : null;
}

// Port of SliderFrame — 48x48 downsampled fingerprint of the puzzle area
// used to detect "same puzzle" between captures.
export class SliderFrame {
  constructor(move, px, w, h) {
    this.move = move;
    this.width = w;
    this.height = h;
    this.left = move.imageLeft;
    this.top = move.imageTop;
    this.right = move.imageRight > this.left ? move.imageRight : w;
    this.bottom = move.imageBottom > this.top ? move.imageBottom : h;
    this.sample = new Int32Array(48 * 48);
    for (let y = 0; y < 48; y++) {
      for (let x = 0; x < 48; x++) {
        const sx = this.left + ((x * 2 + 1) * (this.right - this.left)) / 96 | 0;
        const sy = this.top + ((y * 2 + 1) * (this.bottom - this.top)) / 96 | 0;
        this.sample[y * 48 + x] = px[sy * w + sx];
      }
    }
  }
  samePuzzle(other) {
    if (!other || this.width !== other.width || this.height !== other.height ||
        this.left !== other.left ||
        this.top !== other.top || this.right !== other.right || this.bottom !== other.bottom) return false;
    const tol = Math.max(1.5, this.move.pieceWidth * 0.025);
    if (Math.abs(this.move.fromX - other.move.fromX) > tol ||
        Math.abs(this.move.fromY - other.move.fromY) > tol ||
        Math.abs((this.move.toX - this.move.fromX) - (other.move.toX - other.move.fromX)) > tol) return false;
    let diff = 0, bad = 0;
    for (let i = 0; i < this.sample.length; i++) {
      const a = this.sample[i], b = other.sample[i];
      const dr = Math.abs(((a >> 16) & 0xFF) - ((b >> 16) & 0xFF));
      const dg = Math.abs(((a >> 8) & 0xFF) - ((b >> 8) & 0xFF));
      const db = Math.abs((a & 0xFF) - (b & 0xFF));
      diff += dr + dg + db;
      if (Math.max(dr, dg, db) > 18) bad++;
    }
    return diff <= this.sample.length * 3 * 2.5 && bad <= this.sample.length * 0.015;
  }
}

// Port of SliderViewport.captureScale — pick downscale factor so the
// capture stays under ~900k px.
export function captureScale(w, h, density = 1) {
  const target = Math.max(480, Math.min(840, (w / Math.max(0.1, density)) * 0.8));
  const area = Math.sqrt(890000 / (w * h));
  return Math.min(1, Math.min(target / w, area));
}
