// Port of com.arena.reward.CaptchaImageGrid + ImageChoiceFrame
// Detects the "choose the most alike" 6-image grid + OK button
// in a Tencent captcha widget. Works on ARGB int[] pixels.

export class Cell {
  constructor(left, top, right, bottom) {
    this.left = left; this.top = top; this.right = right; this.bottom = bottom;
  }
  width() { return this.right - this.left; }
  height() { return this.bottom - this.top; }
}

// the bright blue of the "Verification" header + OK button
function blue(n) {
  const g = (n >> 8) & 0xFF;
  return ((n >> 16) & 0xFF) < 45 && g > 80 && g < 180 && (n & 0xFF) > 220;
}

function white(n) {
  return ((n >> 16) & 0xFF) >= 240 && ((n >> 8) & 0xFF) >= 240 && (n & 0xFF) >= 240;
}

function whiteLine(px, w, vertical, at, from, to) {
  let count = 0;
  for (let i = from; i < to; i++) {
    const n = vertical ? px[i * w + at] : px[at * w + i];
    if (((n >> 16) & 0xFF) >= 200 && ((n >> 8) & 0xFF) >= 200 && (n & 0xFF) >= 200) count++;
  }
  return to > from && count >= (to - from) * 0.97;
}

// find the white separator band nearest `center` within ±range
function band(px, w, h, vertical, center, range, from, to) {
  if (vertical) h = w; // vertical scans are bounded by image width
  const lo = Math.max(0, center - range);
  const hi = Math.min(h, center + range + 1);
  let best = null, bestDist = Infinity;
  for (let i = lo; i < hi; i++) {
    if (!whiteLine(px, w, vertical, i, from, to)) continue;
    let end = i;
    while (end + 1 < hi && whiteLine(px, w, vertical, end + 1, from, to)) end++;
    const d = Math.abs((i + end) / 2 - center);
    if (d < bestDist) { bestDist = d; best = [i, end + 1]; }
    i = end;
  }
  return best;
}

function empty(px, w, cell) {
  let count = 0;
  for (let y = cell.top; y < cell.bottom; y++)
    for (let x = cell.left; x < cell.right; x++)
      if (!white(px[y * w + x])) count++;
  return count < cell.width() * cell.height() * 0.1;
}

function blueRow(px, w, y, from, to) {
  let count = 0;
  for (let i = from; i < to; i++) if (blue(px[y * w + i])) count++;
  return count >= (to - from) * 0.55;
}

function trimGutter(b, center, wdt) {
  const want = Math.round(center - wdt / 2);
  const lo = Math.max(b[0], Math.min(b[1] - wdt, want));
  if (Math.abs(lo - want) > Math.max(2, wdt * 0.4)) return null;
  return [lo, wdt + lo];
}

function rows(px, w, h, left, right, yTop, rowH, slack) {
  const y2 = yTop + rowH * 2;
  if (y2 + slack >= h) return null;
  const bandA = band(px, w, h, false, yTop + rowH, slack, left, right);
  const bandB = band(px, w, h, false, y2, slack, left, right);
  if (!bandA || !bandB) return null;
  const h1 = bandA[0] - yTop;
  const h2 = bandB[0] - bandA[1];
  if (!(h1 >= 20 && h2 >= 20) || Math.abs(h1 - h2) > Math.max(3, Math.min(h1, h2) * 0.1)) return null;
  const totalW = right - left;
  const band1 = band(px, w, h, true, left + totalW / 3, slack, yTop, bandB[0]);
  const band2 = band(px, w, h, true, left + (totalW * 2) / 3, slack, yTop, bandB[0]);
  if (!band1 || !band2 || band1[1] >= band2[0]) return null;
  let g1 = band1, g2 = band2;
  const wB = g2[1] - g2[0], wA = g1[1] - g1[0];
  if (wB > wA * 1.75) g2 = trimGutter(g2, (left + right - (g1[0] + g1[1]) / 2), wA);
  else if (wA > wB * 1.75) g1 = trimGutter(g1, (left + right - (g2[0] + g2[1]) / 2), wB);
  if (!g1 || !g2) return null;
  const xs = [left, g1[1], g2[1]];
  const xe = [g1[0], g2[0], right];
  const gaps = [xe[0] - xs[0], xe[1] - xs[1], xe[2] - xs[2]];
  const gmin = Math.min(...gaps), gmax = Math.max(...gaps);
  if (gmax - gmin > Math.max(3, gmin * 0.1)) return null;
  const rowT = [yTop, bandA[1]];
  const rowB = [bandA[0], bandB[0]];
  const cells = new Array(6);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 3; c++) {
      const cell = new Cell(xs[c], rowT[r], xe[c], rowB[r]);
      if (cell.width() < 20 || cell.height() < 20 ||
          cell.width() < cell.height() * 0.65 || cell.width() > cell.height() * 1.6 ||
          empty(px, w, cell)) return null;
      cells[r * 3 + c] = cell;
    }
  }
  return cells;
}

function belowHeader(px, w, h, left, right, y) {
  const fw = right - left;
  const slack = Math.max(2, Math.round(0.035 * fw));
  // desktop Chrome renders a wider white gap under the header than the
  // Android WebView the constants were tuned on — allow a larger skip
  const limit = Math.min(h, y + Math.max(slack, Math.round(0.09 * fw)));
  while (y < limit && !whiteLine(px, w, false, y, left, right)) y++;
  while (y < limit && whiteLine(px, w, false, y, left, right)) y++;
  if (y === limit) return null;
  for (const k of [1.0, 0.85, 1.15, 0.7, 1.3, 1.45]) {
    const cells = rows(px, w, h, left, right, y, Math.round(k * fw / 3), slack);
    if (cells) return cells;
  }
  return null;
}

// flood fill blue components → find the wide header bar → grid below it
export function find(px, w, h) {
  if (!px || w < 90 || h < 90 || px.length !== w * h) return null;
  const visited = new Uint8Array(px.length);
  const stack = new Int32Array(px.length);
  let cells = null;
  for (let i = 0; i < px.length; i++) {
    if (visited[i] || !blue(px[i])) continue;
    let minX = i % w, maxX = minX, minY = (i / w) | 0, maxY = minY;
    let size = 0;
    stack[size++] = i; visited[i] = 1;
    for (let j = 0; j < size; j++) {
      const idx = stack[j];
      const x = idx % w, y = (idx / w) | 0;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      const nb = [x > 0 ? idx - 1 : -1, x + 1 < w ? idx + 1 : -1, y > 0 ? idx - w : -1, y + 1 < h ? idx + w : -1];
      for (const q of nb) {
        if (q >= 0 && !visited[q] && blue(px[q])) { visited[q] = 1; stack[size++] = q; }
      }
    }
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw < 90 || bh < 12 || bw < bh * 3 || bw > bh * 10) continue;
    if (size < bw * bh * 0.55) continue;
    const found = belowHeader(px, w, h, minX, maxX + 1, maxY + 1);
    if (!found) continue;
    if (cells) return null; // two headers → ambiguous
    cells = found;
  }
  return cells;
}

// find the blue OK button below the cell grid
export function confirmButton(px, w, h, cells) {
  const gridL = cells[0].left, gridR = cells[2].right;
  const gw = gridR - gridL;
  const yTop = cells[5].bottom;
  const xFrom = gridL + (gw * 3) / 5 | 0;
  const yEnd = Math.min(h, (gw / 4 | 0) + yTop);
  let runTop = 0, runL = 0, runR = 0;
  for (let y = yTop; y < yEnd; y++) {
    let x = xFrom;
    while (x < gridR) {
      if (!blue(px[y * w + x])) { x++; continue; }
      let e = x;
      while (e + 1 < gridR && blue(px[y * w + e + 1])) e++;
      const len = e - x + 1;
      if (len > runR - runL && len >= gw * 0.08 && len <= gw * 0.25) {
        runTop = y; runL = x; runR = e + 1;
      }
      x = e;
    }
  }
  if (runR === runL) return null;
  let top = runTop;
  while (top - 1 >= yTop && blueRow(px, w, top - 1, runL, runR)) top--;
  let bottom = runTop + 1;
  while (bottom < yEnd && blueRow(px, w, bottom, runL, runR)) bottom++;
  const bh = bottom - top;
  if (bh < gw * 0.035 || bh > gw * 0.16) return null;
  return new Cell(runL, top, runR, bottom);
}

// Port of ImageChoiceFrame — grid + prompt sampling for stability checks
export class ImageChoiceFrame {
  constructor(px, w, h, cells, confirm) {
    this.width = w; this.height = h;
    this.cells = cells; this.confirm = confirm;
    this.sample = this.samples(px, w);
    this.prompt = this.promptSamples(px, w);
  }
  samples(px, w) {
    const out = new Int32Array(this.cells.length * 16 * 16);
    for (let i = 0; i < this.cells.length; i++) {
      const c = this.cells[i];
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          const sx = c.left + (((x * 2 + 1) * c.width()) / 32 | 0);
          const sy = c.top + (((y * 2 + 1) * c.height()) / 32 | 0);
          out[i * 256 + y * 16 + x] = px[sy * w + sx];
        }
      }
    }
    return out;
  }
  promptSamples(px, w) {
    const left = this.cells[0].left, right = this.cells[2].right, top = this.cells[0].top;
    const pw = right - left;
    const top0 = Math.max(0, top - Math.round(pw * 0.3));
    const out = new Int32Array(256);
    for (let y = 0; y < 16; y++) {
      for (let x = 0; x < 16; x++) {
        const sx = left + (((x * 2 + 1) * pw) / 32 | 0);
        const sy = top0 + (((y * 2 + 1) * (top - top0)) / 32 | 0);
        out[y * 16 + x] = px[sy * w + sx];
      }
    }
    return out;
  }
  static close(a, b, skipBlock = -1) {
    let diff = 0, bad = 0, n = 0;
    for (let i = 0; i < a.length; i++) {
      if (skipBlock >= 0 && (i / 256 | 0) === skipBlock) continue;
      const dr = Math.abs(((a[i] >> 16) & 0xFF) - ((b[i] >> 16) & 0xFF));
      const dg = Math.abs(((a[i] >> 8) & 0xFF) - ((b[i] >> 8) & 0xFF));
      const db = Math.abs((a[i] & 0xFF) - (b[i] & 0xFF));
      diff += dr + dg + db;
      if (Math.max(dr, dg, db) > 18) bad++;
      n++;
    }
    return diff <= n * 3 * 2.5 && bad <= n * 0.015;
  }
  sameSamples(sample, skipIdx) { return ImageChoiceFrame.close(this.sample, sample, skipIdx); }
  samePrompt(other) { return ImageChoiceFrame.close(this.prompt, other.prompt); }
  samePuzzle(o) {
    if (!o || this.width !== o.width || this.height !== o.height) return false;
    const c = this.confirm, oc = o.confirm;
    if (c.left !== oc.left || c.top !== oc.top || c.right !== oc.right || c.bottom !== oc.bottom) return false;
    for (let i = 0; i < 6; i++) {
      const a = this.cells[i], b = o.cells[i];
      if (a.left !== b.left || a.top !== b.top || a.right !== b.right || a.bottom !== b.bottom) return false;
    }
    return this.sameSamples(o.sample, -1) && this.samePrompt(o);
  }
  // crop each cell into {x,y,w,h,pixels} regions for the model
  cellImages(px, w) {
    return this.cells.map(c => {
      const out = new Int32Array(c.width() * c.height());
      for (let y = 0; y < c.height(); y++)
        for (let x = 0; x < c.width(); x++)
          out[y * c.width() + x] = px[(c.top + y) * w + (c.left + x)];
      return { w: c.width(), h: c.height(), pixels: out };
    });
  }
  // verify the puzzle still shows the same images (except clicked cell `idx`)
  matches(px, w, h, idx) {
    return this.width === w && this.height === h &&
      this.sameSamples(this.samples(px, w), idx);
  }
}

// cosine distance + argmax-mean-distance (odd one out), port of
// MobileNetImageComparison.compare + mostDifferentIndices — but computed
// on whatever feature vectors the model backend returns.
export function cosineDistance(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  const d = Math.sqrt(na) * Math.sqrt(nb);
  return d === 0 ? 0 : Math.max(0, Math.min(2, 1 - dot / d));
}

export function mostDifferentIndex(features) {
  const n = features.length;
  const dist = new Array(n).fill(0);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const d = cosineDistance(features[i], features[j]);
      dist[i] += d; dist[j] += d;
    }
  for (let i = 0; i < n; i++) dist[i] /= n - 1;
  let best = 0;
  for (let i = 1; i < n; i++) if (dist[i] > dist[best]) best = i;
  return { index: best, distances: dist };
}
