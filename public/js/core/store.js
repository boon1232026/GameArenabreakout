import {
  QueueStatus,
  sanitizeAccount,
  sanitizeApproval,
  sanitizeItem,
  sanitizeQueueItem,
  sanitizeSnapshot,
  sanitizeStrategy,
  sanitizeTransaction,
  cleanText,
  nowIso,
} from './manager.js';

export const STORAGE_KEY = 'ab-trading-manager.v1';
const MAX_LOGS = 500;

export function createInitialData() {
  return {
    version: 1,
    accounts: [],
    queue: [],
    approvals: [],
    items: [],
    marketSnapshots: [],
    strategies: [],
    transactions: [],
    logs: [{ id: 'log_start', level: 'info', message: 'เปิด AB Trading Manager แล้ว', createdAt: nowIso() }],
  };
}

function validArray(raw, sanitizer) {
  if (!Array.isArray(raw)) return [];
  const output = [];
  for (const item of raw) {
    try {
      output.push(sanitizer(item));
    } catch {
    }
  }
  return output;
}

function sanitizeLog(input = {}) {
  return {
    id: cleanText(input.id, 80) || `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    level: ['info', 'success', 'warning', 'error'].includes(input.level) ? input.level : 'info',
    message: cleanText(input.message, 500) || '—',
    createdAt: input.createdAt || nowIso(),
  };
}

export function sanitizeData(raw) {
  const data = createInitialData();
  if (!raw || typeof raw !== 'object') return data;
  data.accounts = validArray(raw.accounts, sanitizeAccount);
  data.queue = validArray(raw.queue, sanitizeQueueItem);
  data.approvals = validArray(raw.approvals, sanitizeApproval);
  data.items = validArray(raw.items, sanitizeItem);
  data.marketSnapshots = validArray(raw.marketSnapshots, sanitizeSnapshot);
  data.strategies = validArray(raw.strategies, sanitizeStrategy);
  data.transactions = validArray(raw.transactions, sanitizeTransaction);
  data.logs = validArray(raw.logs, sanitizeLog).slice(-MAX_LOGS);
  if (!data.logs.length) data.logs = createInitialData().logs;
  return data;
}

export function loadManagerData(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    return sanitizeData(raw ? JSON.parse(raw) : null);
  } catch {
    return createInitialData();
  }
}

export function saveManagerData(data, storage = globalThis.localStorage) {
  storage?.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function addLog(data, message, level = 'info') {
  data.logs.push({ id: `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, level, message: cleanText(message, 500), createdAt: nowIso() });
  if (data.logs.length > MAX_LOGS) data.logs.splice(0, data.logs.length - MAX_LOGS);
}

export function pendingApprovalForQueue(data, queueId) {
  return data.approvals.find((approval) => approval.queueId === queueId && approval.status === 'pending');
}

export function openQueueItem(data) {
  return data.queue.find((item) => item.status === QueueStatus.APPROVAL);
}
