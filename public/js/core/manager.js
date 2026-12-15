export const APP_NAME = 'AB Trading Manager';
export const CURRENCY = 'Koen';

export const AccountStatus = Object.freeze({
  ACTIVE: 'active',
  PAUSED: 'paused',
  REVIEW: 'review',
});

export const QueueStatus = Object.freeze({
  WAITING: 'waiting',
  APPROVAL: 'awaiting_approval',
  DONE: 'done',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const ApprovalStatus = Object.freeze({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
});

export const TransactionType = Object.freeze({
  BUY: 'buy',
  SELL: 'sell',
});

const ACCOUNT_STATUSES = new Set(Object.values(AccountStatus));
const QUEUE_STATUSES = new Set(Object.values(QueueStatus));
const APPROVAL_STATUSES = new Set(Object.values(ApprovalStatus));
const TRANSACTION_TYPES = new Set(Object.values(TransactionType));

export function uid(prefix = 'id') {
  const random = globalThis.crypto?.randomUUID?.() || `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${random}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function cleanText(value, maxLength = 240) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function toNumber(value, field = 'number', { min = null, max = null } = {}) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new Error(`${field} ต้องเป็นตัวเลข`);
  if (min !== null && number < min) throw new Error(`${field} ต้องไม่น้อยกว่า ${min}`);
  if (max !== null && number > max) throw new Error(`${field} ต้องไม่เกิน ${max}`);
  return number;
}

export function sanitizeAccount(input = {}) {
  const alias = cleanText(input.alias || input.account || input.email || input.name, 160);
  if (!alias) throw new Error('บัญชีต้องมีชื่อหรืออีเมล');
  const status = ACCOUNT_STATUSES.has(input.status) ? input.status : AccountStatus.REVIEW;
  return {
    id: cleanText(input.id, 80) || uid('acct'),
    alias,
    group: cleanText(input.group, 80),
    note: cleanText(input.note, 320),
    source: cleanText(input.source, 80) || 'manual',
    status,
    createdAt: input.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

export function mergeAccounts(existing, rows, source = 'import') {
  const accounts = [...existing];
  const seen = new Set(existing.map((account) => account.alias.toLowerCase()));
  const added = [];
  const skipped = [];

  for (const row of rows) {
    const candidate = sanitizeAccount({ ...row, source });
    const key = candidate.alias.toLowerCase();
    if (seen.has(key)) {
      skipped.push(candidate.alias);
      continue;
    }
    seen.add(key);
    accounts.push(candidate);
    added.push(candidate);
  }
  return { accounts, added, skipped };
}

export function sanitizeItem(input = {}) {
  const name = cleanText(input.name || input.item || input.label, 160);
  if (!name) throw new Error('Item ต้องมีชื่อ');
  return {
    id: cleanText(input.id, 80) || uid('item'),
    name,
    category: cleanText(input.category, 80) || 'General',
    rarity: cleanText(input.rarity, 60) || 'Common',
    referenceId: cleanText(input.referenceId || input.reference_id, 100),
    createdAt: input.createdAt || nowIso(),
  };
}

export function sanitizeSnapshot(input = {}) {
  const itemId = cleanText(input.itemId || input.item_id, 80);
  if (!itemId) throw new Error('Snapshot ต้องมี item');
  return {
    id: cleanText(input.id, 80) || uid('snap'),
    itemId,
    buyPrice: toNumber(input.buyPrice ?? input.buy_price, 'Buy price', { min: 0 }),
    sellPrice: toNumber(input.sellPrice ?? input.sell_price, 'Sell price', { min: 0 }),
    volume: toNumber(input.volume ?? 0, 'Volume', { min: 0 }),
    source: cleanText(input.source, 80) || 'manual',
    recordedAt: input.recordedAt || input.recorded_at || nowIso(),
  };
}

export function sanitizeStrategy(input = {}) {
  const name = cleanText(input.name, 120);
  const itemId = cleanText(input.itemId || input.item_id, 80);
  if (!name) throw new Error('Strategy ต้องมีชื่อ');
  if (!itemId) throw new Error('Strategy ต้องเลือก item');
  return {
    id: cleanText(input.id, 80) || uid('strategy'),
    name,
    itemId,
    maxBuyPrice: toNumber(input.maxBuyPrice ?? input.max_buy_price, 'Max buy', { min: 0 }),
    minSellPrice: toNumber(input.minSellPrice ?? input.min_sell_price, 'Min sell', { min: 0 }),
    minProfit: toNumber(input.minProfit ?? input.min_profit, 'Min profit', { min: 0 }),
    feePct: toNumber(input.feePct ?? input.fee_pct ?? 0, 'Fee %', { min: 0, max: 100 }),
    quantity: toNumber(input.quantity ?? 1, 'Quantity', { min: 0.000001 }),
    enabled: input.enabled !== false,
    createdAt: input.createdAt || nowIso(),
  };
}

export function sanitizeTransaction(input = {}) {
  const type = cleanText(input.type, 20).toLowerCase();
  const itemId = cleanText(input.itemId || input.item_id, 80);
  if (!TRANSACTION_TYPES.has(type)) throw new Error('Transaction type ต้องเป็น buy หรือ sell');
  if (!itemId) throw new Error('Transaction ต้องเลือก item');
  return {
    id: cleanText(input.id, 80) || uid('tx'),
    type,
    itemId,
    quantity: toNumber(input.quantity, 'Quantity', { min: 0.000001 }),
    unitPrice: toNumber(input.unitPrice ?? input.unit_price ?? input.price, 'Unit price', { min: 0 }),
    fee: toNumber(input.fee ?? 0, 'Fee', { min: 0 }),
    occurredAt: input.occurredAt || input.occurred_at || nowIso(),
    note: cleanText(input.note, 320),
  };
}

export function sanitizeQueueItem(input = {}) {
  const accountId = cleanText(input.accountId || input.account_id, 80);
  if (!accountId) throw new Error('Queue item ต้องมี account');
  const status = QUEUE_STATUSES.has(input.status) ? input.status : QueueStatus.WAITING;
  return {
    id: cleanText(input.id, 80) || uid('job'),
    accountId,
    accountAlias: cleanText(input.accountAlias || input.account_alias, 160),
    action: cleanText(input.action, 80) || 'manual_sync',
    status,
    detail: cleanText(input.detail, 240),
    createdAt: input.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

export function sanitizeApproval(input = {}) {
  const accountId = cleanText(input.accountId || input.account_id, 80);
  const queueId = cleanText(input.queueId || input.queue_id, 80);
  if (!accountId || !queueId) throw new Error('Approval ต้องเชื่อมกับ account และ queue');
  const status = APPROVAL_STATUSES.has(input.status) ? input.status : ApprovalStatus.PENDING;
  return {
    id: cleanText(input.id, 80) || uid('approval'),
    accountId,
    accountAlias: cleanText(input.accountAlias || input.account_alias, 160),
    queueId,
    status,
    note: cleanText(input.note, 240),
    createdAt: input.createdAt || nowIso(),
    updatedAt: nowIso(),
  };
}

export function snapshotsForItem(snapshots, itemId) {
  return snapshots
    .filter((snapshot) => snapshot.itemId === itemId)
    .sort((left, right) => new Date(right.recordedAt) - new Date(left.recordedAt));
}

export function marketMetrics(snapshots, itemId) {
  const rows = snapshotsForItem(snapshots, itemId);
  if (!rows.length) return null;
  const average = (field) => rows.reduce((sum, row) => sum + row[field], 0) / rows.length;
  const latest = rows[0];
  return {
    latest,
    samples: rows.length,
    averageBuy: average('buyPrice'),
    averageSell: average('sellPrice'),
    bestBuy: Math.min(...rows.map((row) => row.buyPrice)),
    bestSell: Math.max(...rows.map((row) => row.sellPrice)),
    spread: latest.sellPrice - latest.buyPrice,
    volume: rows.reduce((sum, row) => sum + row.volume, 0),
  };
}

export function evaluateStrategy(strategy, snapshot) {
  if (!strategy.enabled) return { action: 'disabled', expectedProfit: 0, reason: 'ปิดใช้งาน' };
  if (!snapshot) return { action: 'no_market', expectedProfit: 0, reason: 'ไม่มีข้อมูลตลาด' };
  const fee = strategy.feePct / 100;
  const expectedProfit = (snapshot.sellPrice * (1 - fee) - snapshot.buyPrice * (1 + fee)) * strategy.quantity;
  if (snapshot.buyPrice <= strategy.maxBuyPrice && expectedProfit >= strategy.minProfit) {
    return { action: 'buy', expectedProfit, reason: `Buy ${snapshot.buyPrice} ≤ ${strategy.maxBuyPrice}` };
  }
  if (snapshot.sellPrice >= strategy.minSellPrice) {
    return { action: 'sell', expectedProfit, reason: `Sell ${snapshot.sellPrice} ≥ ${strategy.minSellPrice}` };
  }
  return { action: 'watch', expectedProfit, reason: 'ยังไม่เข้าเงื่อนไข' };
}

export function inventoryReport(transactions) {
  const rows = new Map();
  const ordered = [...transactions].sort((left, right) => new Date(left.occurredAt) - new Date(right.occurredAt));
  const summary = { buys: 0, sells: 0, fees: 0, realizedProfit: 0, oversold: false };

  for (const transaction of ordered) {
    const row = rows.get(transaction.itemId) || { itemId: transaction.itemId, quantity: 0, costBasis: 0, realizedProfit: 0 };
    summary.fees += transaction.fee;
    if (transaction.type === TransactionType.BUY) {
      row.quantity += transaction.quantity;
      row.costBasis += transaction.quantity * transaction.unitPrice + transaction.fee;
      summary.buys += transaction.quantity * transaction.unitPrice;
    } else {
      const available = Math.max(row.quantity, 0);
      const averageCost = available ? row.costBasis / available : 0;
      const quantityCovered = Math.min(transaction.quantity, available);
      const costRemoved = averageCost * quantityCovered;
      const revenue = transaction.quantity * transaction.unitPrice;
      const profit = revenue - transaction.fee - costRemoved;
      row.quantity -= transaction.quantity;
      row.costBasis = Math.max(0, row.costBasis - costRemoved);
      row.realizedProfit += profit;
      summary.sells += revenue;
      summary.realizedProfit += profit;
      if (row.quantity < 0) summary.oversold = true;
    }
    rows.set(transaction.itemId, row);
  }
  return { rows: [...rows.values()], summary };
}

export function formatNumber(value, digits = 2) {
  return new Intl.NumberFormat('th-TH', { maximumFractionDigits: digits }).format(Number(value) || 0);
}
