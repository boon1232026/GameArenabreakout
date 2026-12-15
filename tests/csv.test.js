import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRecordsFromCsv, accountsFromCsv, accountsFromText, parseCsv, toCsv } from '../public/js/core/csv.js';

test('CSV handles BOM, quoted delimiters, newlines, and escaped quotes', () => {
  const rows = parseCsv('\ufeffaccount,note\r\n"demo,01","line 1\nline ""2"""\r\n');
  assert.deepEqual(rows, [['account', 'note'], ['demo,01', 'line 1\nline "2"']]);
});

test('account import reads only the first column and skips a header', () => {
  assert.deepEqual(accountsFromCsv('email,password\na@example.test,not-retained\nb@example.test,not-retained'), ['a@example.test', 'b@example.test']);
  assert.deepEqual(accountsFromText('demo-01\ndemo-02'), ['demo-01', 'demo-02']);
});

test('batch CSV keeps only account and ignores secret columns', () => {
  assert.deepEqual(accountRecordsFromCsv('account,password\ndemo-01,not-retained\ndemo-02,not-retained'), [
    { account: 'demo-01' },
    { account: 'demo-02' },
  ]);
});

test('CSV rejects malformed quotes and excessive accounts', () => {
  assert.throws(() => parseCsv('account\n"unfinished'), /คำพูดไม่ครบ/);
  assert.throws(() => parseCsv('account\n"closed"trailing'), /ต่อท้าย/);
  assert.throws(() => accountsFromCsv('a\nb\nc', { maxRows: 2 }), /สูงสุด 2/);
});

test('CSV export quotes values and preserves Unicode', () => {
  const csv = toCsv([['account', 'summary'], ['demo,01', 'สำเร็จ "mock"']]);
  assert.equal(csv, '\ufeffaccount,summary\r\n"demo,01","สำเร็จ ""mock"""\r\n');
});
