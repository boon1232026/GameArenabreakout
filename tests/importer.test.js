import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRowsFromCsv, accountRowsFromRows, xlsxRowsFromBuffer } from '../public/js/core/importer.js';

function storedZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const nameBytes = Buffer.from(name);
    const data = Buffer.from(content);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    localParts.push(local, nameBytes, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const centralDirectory = Buffer.concat(centralParts);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(centralDirectory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDirectory, end]);
}

test('CSV account import keeps allowed headers and ignores secret columns', () => {
  const rows = accountRowsFromCsv('email,password,group\nalpha@example.test,secret-a,QA\nbeta@example.test,secret-b,Ops\n');
  assert.deepEqual(rows, [
    { alias: 'alpha@example.test', group: 'QA', note: '', status: 'review' },
    { alias: 'beta@example.test', group: 'Ops', note: '', status: 'review' },
  ]);
  assert.equal('password' in rows[0], false);
});

test('XLSX reader extracts shared strings and worksheet rows', async () => {
  const workbook = storedZip({
    'xl/sharedStrings.xml': '<sst><si><t>email</t></si><si><t>password</t></si><si><t>group</t></si><si><t>alpha@example.test</t></si><si><t>secret</t></si><si><t>QA</t></si></sst>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2" t="s"><v>5</v></c></row></sheetData></worksheet>',
  });
  const rows = await xlsxRowsFromBuffer(workbook);
  assert.equal(rows[0][0], 'email');
  assert.equal(rows[1][0], 'alpha@example.test');
  assert.deepEqual(accountRowsFromRows(rows), [{ alias: 'alpha@example.test', group: 'QA', note: '', status: 'review' }]);
});
