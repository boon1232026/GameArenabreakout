import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateStrategy, inventoryReport, marketMetrics, mergeAccounts, sanitizeAccount, sanitizeSnapshot, sanitizeStrategy, sanitizeTransaction } from '../public/js/core/manager.js';

test('mergeAccounts keeps only non-secret identity fields and skips duplicates', () => {
  const existing = [sanitizeAccount({ alias: 'alpha@example.test' })];
  const result = mergeAccounts(existing, [
    { alias: 'alpha@example.test', password: 'must-not-copy' },
    { email: 'beta@example.test', token: 'must-not-copy', group: 'QA' },
  ], 'test.csv');
  assert.equal(result.accounts.length, 2);
  assert.equal(result.added.length, 1);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.accounts[1].alias, 'beta@example.test');
  assert.equal(result.accounts[1].group, 'QA');
  assert.equal('password' in result.accounts[1], false);
  assert.equal('token' in result.accounts[1], false);
});

test('marketMetrics reports latest, spread, and averages', () => {
  const snapshots = [
    sanitizeSnapshot({ itemId: 'item_1', buyPrice: 90, sellPrice: 120, volume: 3, recordedAt: '2025-01-01T00:00:00Z' }),
    sanitizeSnapshot({ itemId: 'item_1', buyPrice: 100, sellPrice: 140, volume: 5, recordedAt: '2025-01-02T00:00:00Z' }),
  ];
  const metrics = marketMetrics(snapshots, 'item_1');
  assert.equal(metrics.latest.buyPrice, 100);
  assert.equal(metrics.spread, 40);
  assert.equal(metrics.averageBuy, 95);
  assert.equal(metrics.volume, 8);
});

test('evaluateStrategy returns actionable buy only when profit threshold is met', () => {
  const strategy = sanitizeStrategy({ name: 's', itemId: 'item_1', maxBuyPrice: 100, minSellPrice: 130, minProfit: 10, feePct: 5, quantity: 2 });
  const buy = evaluateStrategy(strategy, sanitizeSnapshot({ itemId: 'item_1', buyPrice: 90, sellPrice: 120 }));
  const watch = evaluateStrategy(strategy, sanitizeSnapshot({ itemId: 'item_1', buyPrice: 98, sellPrice: 101 }));
  assert.equal(buy.action, 'buy');
  assert.ok(buy.expectedProfit > 0);
  assert.equal(watch.action, 'watch');
});

test('inventoryReport calculates weighted cost and realized profit', () => {
  const report = inventoryReport([
    sanitizeTransaction({ type: 'buy', itemId: 'item_1', quantity: 2, unitPrice: 100, fee: 10, occurredAt: '2025-01-01T00:00:00Z' }),
    sanitizeTransaction({ type: 'buy', itemId: 'item_1', quantity: 2, unitPrice: 120, fee: 10, occurredAt: '2025-01-02T00:00:00Z' }),
    sanitizeTransaction({ type: 'sell', itemId: 'item_1', quantity: 2, unitPrice: 150, fee: 5, occurredAt: '2025-01-03T00:00:00Z' }),
  ]);
  const row = report.rows.find((entry) => entry.itemId === 'item_1');
  assert.equal(row.quantity, 2);
  assert.equal(row.costBasis, 230);
  assert.equal(report.summary.fees, 25);
  assert.equal(report.summary.realizedProfit, 65);
});
