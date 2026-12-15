import { parseCsv } from './csv.js';

const XLSX_LIMITS = Object.freeze({ maxFileBytes: 10 * 1024 * 1024, maxUnpackedBytes: 64 * 1024 * 1024, maxRows: 2000 });
const SECRET_HEADER = /pass|secret|token|key|credential|session|otp|auth|รหัส|พาส/i;
const FIELD_HEADERS = {
  alias: new Set(['alias', 'name', 'label', 'account', 'accountname', 'username', 'user', 'email', 'e-mail', 'อีเมล', 'อีเมล์', 'ชื่อบัญชี', 'บัญชี']),
  group: new Set(['group', 'team', 'category', 'กลุ่ม', 'ทีม']),
  note: new Set(['note', 'notes', 'memo', 'remark', 'หมายเหตุ']),
  status: new Set(['status', 'state', 'สถานะ']),
};
const MARKET_HEADERS = {
  item: new Set(['item', 'itemid', 'item_id', 'itemname', 'item_name', 'name', 'สินค้า', 'ไอเทม']),
  buyPrice: new Set(['buy', 'buyprice', 'buy_price', 'bid', 'ราคารับซื้อ']),
  sellPrice: new Set(['sell', 'sellprice', 'sell_price', 'ask', 'price', 'ราคาขาย']),
  volume: new Set(['volume', 'qty', 'quantity', 'จำนวน']),
  recordedAt: new Set(['recordedat', 'recorded_at', 'date', 'time', 'วันที่']),
  source: new Set(['source', 'market', 'ที่มา']),
};

const normalizeHeader = (value) => String(value ?? '').trim().toLowerCase().replace(/[\s_.-]+/g, '');

function findField(header, fields) {
  const normalized = normalizeHeader(header);
  if (!normalized || SECRET_HEADER.test(normalized)) return null;
  for (const [field, aliases] of Object.entries(fields)) {
    if (aliases.has(normalized)) return field;
  }
  return null;
}

function mappedRows(rows, fields) {
  const headerIndex = rows.findIndex((row) => row.some((cell) => findField(cell, fields)));
  if (headerIndex < 0) {
    return rows.map((row) => ({ alias: String(row[0] ?? '').trim() }));
  }
  const header = rows[headerIndex].map((cell) => findField(cell, fields));
  return rows.slice(headerIndex + 1).map((row) => {
    const output = {};
    header.forEach((field, index) => {
      if (!field) return;
      const value = String(row[index] ?? '').trim();
      if (value && output[field] === undefined) output[field] = value;
    });
    if (!output.alias && output.account) output.alias = output.account;
    return output;
  });
}

export function accountRowsFromRows(rows) {
  return mappedRows(rows, FIELD_HEADERS)
    .map((row) => ({ alias: row.alias || '', group: row.group || '', note: row.note || '', status: row.status || 'review' }))
    .filter((row) => row.alias)
    .slice(0, XLSX_LIMITS.maxRows);
}

export function accountRowsFromCsv(text) {
  return accountRowsFromRows(parseCsv(text));
}

function decodeXml(value) {
  return String(value ?? '')
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)))
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function xmlTexts(fragment, tag) {
  const matches = fragment.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'g')) || [];
  return matches.map((match) => decodeXml(match.replace(new RegExp(`^<${tag}(?:\\s[^>]*)?>|<\\/${tag}>$`, 'g'), '')));
}

function sharedStrings(xml) {
  return (xml.match(/<si[\s\S]*?<\/si>/g) || []).map((item) => xmlTexts(item, 't').join(''));
}

function columnIndex(cellReference) {
  const letters = String(cellReference || '').match(/[A-Z]+/i)?.[0] || 'A';
  return [...letters.toUpperCase()].reduce((index, letter) => index * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  const rowMatches = xml.match(/<row\b[\s\S]*?<\/row>/g) || [];
  for (const rowXml of rowMatches) {
    const row = [];
    const cellRegex = /<c\b([^>]*?)\/>|<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let match;
    while ((match = cellRegex.exec(rowXml))) {
      const attrs = match[1] || match[2] || '';
      const body = match[3] || '';
      const reference = attrs.match(/\br="([A-Z]+\d+)"/i)?.[1];
      const index = columnIndex(reference);
      const type = attrs.match(/\bt="([^"]+)"/)?.[1];
      const rawValue = body.match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1] ?? '';
      let value = '';
      if (type === 's') value = shared[Number(rawValue)] ?? '';
      else if (type === 'inlineStr') value = xmlTexts(body, 't').join('');
      else if (type === 'b') value = rawValue === '1' ? 'TRUE' : 'FALSE';
      else value = decodeXml(rawValue);
      row[index] = value;
    }
    if (row.some((cell) => String(cell ?? '').trim())) rows.push(row);
    if (rows.length > XLSX_LIMITS.maxRows) throw new Error(`XLSX มีมากกว่า ${XLSX_LIMITS.maxRows.toLocaleString()} แถว`);
  }
  return rows;
}

async function inflateRaw(data) {
  if (typeof DecompressionStream === 'undefined') throw new Error('เบราว์เซอร์นี้ยังไม่รองรับการอ่าน XLSX');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzipEntries(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length > XLSX_LIMITS.maxFileBytes) throw new Error('XLSX ใหญ่เกิน 10 MB');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) throw new Error('ไฟล์ XLSX ไม่ถูกต้อง');

  const count = view.getUint16(eocd + 10, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  const entries = new Map();
  const decoder = new TextDecoder();
  let unpacked = 0;

  for (let index = 0, offset = directoryOffset; index < count; index++) {
    if (view.getUint32(offset, true) !== 0x02014b50) break;
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    offset += 46 + nameLength + extraLength + commentLength;
    if (!name || name.endsWith('/')) continue;
    unpacked += uncompressedSize;
    if (unpacked > XLSX_LIMITS.maxUnpackedBytes) throw new Error('XLSX มีข้อมูลขยายใหญ่เกินกำหนด');
    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const localNameLength = view.getUint16(localOffset + 26, true);
    const localExtraLength = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    entries.set(name, method === 8 ? await inflateRaw(compressed) : compressed.slice());
  }
  return entries;
}

export async function xlsxRowsFromBuffer(buffer) {
  const entries = await unzipEntries(buffer);
  const shared = entries.has('xl/sharedStrings.xml') ? sharedStrings(new TextDecoder().decode(entries.get('xl/sharedStrings.xml'))) : [];
  const sheetName = [...entries.keys()].filter((name) => /^xl\/worksheets\/[^/]+\.xml$/i.test(name)).sort()[0];
  if (!sheetName) throw new Error('ไม่พบ worksheet ในไฟล์ XLSX');
  return parseSheet(new TextDecoder().decode(entries.get(sheetName)), shared);
}

export async function accountRowsFromFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xlsx')) return accountRowsFromRows(await xlsxRowsFromBuffer(await file.arrayBuffer()));
  if (name.endsWith('.csv') || file.type.includes('csv') || file.type.startsWith('text/')) return accountRowsFromCsv(await file.text());
  throw new Error('รองรับเฉพาะ CSV และ XLSX');
}

export function marketRowsFromCsv(text) {
  return mappedRows(parseCsv(text), MARKET_HEADERS)
    .filter((row) => row.item)
    .slice(0, XLSX_LIMITS.maxRows);
}
