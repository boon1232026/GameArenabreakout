import test from 'node:test';
import assert from 'node:assert/strict';
import { STORAGE_KEY, addLog, createInitialData, loadManagerData, saveManagerData, sanitizeData } from '../public/js/core/store.js';

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    values,
  };
}

test('sanitizeData drops secret fields and keeps valid collections', () => {
  const data = sanitizeData({
    accounts: [{ alias: 'alpha@example.test', password: 'never-store', token: 'never-store' }],
    items: [{ name: 'Medkit' }],
    transactions: [{ type: 'buy', itemId: 'item_1', quantity: 1, unitPrice: 10 }],
    logs: [{ message: 'hello' }],
  });
  assert.equal(data.accounts[0].alias, 'alpha@example.test');
  assert.equal('password' in data.accounts[0], false);
  assert.equal('token' in data.accounts[0], false);
  assert.equal(data.items.length, 1);
  assert.equal(data.transactions.length, 1);
});

test('manager data persists through storage without credentials', () => {
  const storage = memoryStorage();
  const data = createInitialData();
  data.accounts.push({ id: 'acct_1', alias: 'alpha@example.test', group: 'QA', note: '', source: 'manual', status: 'review', createdAt: '2025-01-01T00:00:00Z', updatedAt: '2025-01-01T00:00:00Z' });
  addLog(data, 'saved');
  saveManagerData(data, storage);
  const loaded = loadManagerData(storage);
  assert.equal(loaded.accounts[0].alias, 'alpha@example.test');
  assert.equal(storage.values.get(STORAGE_KEY).includes('never-store'), false);
});
