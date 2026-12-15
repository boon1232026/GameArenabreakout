export const CSV_LIMITS = Object.freeze({ maxChars: 4_194_304, maxRows: 2_000 });

const HEADER_NAMES = new Set(['account', 'email', 'e-mail', 'name', 'อีเมล', 'อีเมล์', 'บัญชี']);

export function parseCsv(text) {
  if (typeof text !== 'string') throw new TypeError('CSV must be text');
  if (text.length > CSV_LIMITS.maxChars) throw new Error('CSV ใหญ่เกิน 4 MB');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let closedQuote = false;

  const finishRow = () => {
    row.push(field);
    if (row.some((cell) => cell.trim() !== '')) rows.push(row);
    row = [];
    field = '';
    closedQuote = false;
  };

  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index++;
        } else {
          quoted = false;
          closedQuote = true;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (closedQuote && ![',', '\r', '\n'].includes(char)) {
      throw new Error(`CSV มีข้อความต่อท้ายเครื่องหมายคำพูด แถว ${rows.length + 1}`);
    }
    if (char === '"') {
      if (field.length || closedQuote) throw new Error(`CSV มีเครื่องหมายคำพูดผิดตำแหน่ง แถว ${rows.length + 1}`);
      quoted = true;
    } else if (char === ',') {
      row.push(field);
      field = '';
      closedQuote = false;
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++;
      finishRow();
    } else {
      field += char;
    }
  }

  if (quoted) throw new Error('CSV มีเครื่องหมายคำพูดไม่ครบ');
  if (field || row.length || closedQuote) finishRow();
  return rows;
}

export function accountRecordsFromCsv(text, { maxRows = CSV_LIMITS.maxRows } = {}) {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const start = HEADER_NAMES.has(rows[0][0]?.trim().toLowerCase()) ? 1 : 0;
  const records = [];
  for (let index = start; index < rows.length; index++) {
    const account = rows[index][0]?.trim();
    if (!account) continue;
    if (records.length >= maxRows) throw new Error(`รองรับสูงสุด ${maxRows.toLocaleString()} บัญชี`);
    records.push({ account });
  }
  return records;
}

export function accountsFromCsv(text, options = {}) {
  return accountRecordsFromCsv(text, options).map((record) => record.account);
}

export function accountsFromText(text) {
  if (typeof text !== 'string') throw new TypeError('Account input must be text');
  if (text.includes(',') || text.includes('"')) return accountsFromCsv(text);
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const start = lines.length && HEADER_NAMES.has(lines[0].toLowerCase()) ? 1 : 0;
  const accounts = lines.slice(start);
  if (accounts.length > CSV_LIMITS.maxRows) throw new Error(`รองรับสูงสุด ${CSV_LIMITS.maxRows.toLocaleString()} บัญชี`);
  return accounts;
}

export function toCsv(rows) {
  const encode = (value) => {
    const text = String(value ?? '');
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const records = rows.map((row) => (Array.isArray(row) ? row : [row]));
  return `\ufeff${records.map((row) => row.map(encode).join(',')).join('\r\n')}\r\n`;
}
