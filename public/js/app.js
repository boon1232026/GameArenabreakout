import { toCsv } from './core/csv.js';
import { accountRowsFromFile, marketRowsFromCsv } from './core/importer.js';
import {
  AccountStatus,
  ApprovalStatus,
  CURRENCY,
  QueueStatus,
  TransactionType,
  cleanText,
  evaluateStrategy,
  formatNumber,
  inventoryReport,
  marketMetrics,
  mergeAccounts,
  sanitizeAccount,
  sanitizeApproval,
  sanitizeItem,
  sanitizeQueueItem,
  sanitizeSnapshot,
  sanitizeStrategy,
  sanitizeTransaction,
  snapshotsForItem,
  uid,
} from './core/manager.js';
import { addLog, loadManagerData, openQueueItem, pendingApprovalForQueue, sanitizeData, saveManagerData } from './core/store.js';

const byId = (id) => document.getElementById(id);
const data = loadManagerData();
const app = { view: 'dashboard', toastTimer: null, marketFilter: 'all', strategyResults: [] };
const views = ['dashboard', 'accounts', 'queue', 'approvals', 'items', 'market', 'strategy', 'inventory', 'transactions', 'reports', 'logs'];
const accountStatusText = { active: 'Active', paused: 'Paused', review: 'Review' };
const queueStatusText = { waiting: 'Waiting', awaiting_approval: 'Awaiting approval', done: 'Done', failed: 'Failed', cancelled: 'Cancelled' };
const approvalStatusText = { pending: 'Pending', approved: 'Approved', rejected: 'Rejected' };

function toast(message, type = 'info') {
  clearTimeout(app.toastTimer);
  const element = byId('toast');
  element.textContent = message;
  element.className = `toast ${type}`;
  element.hidden = false;
  app.toastTimer = setTimeout(() => { element.hidden = true; }, 4200);
}

function save() {
  saveManagerData(data);
}

function change(mutator, message, level = 'success') {
  mutator(data);
  if (message) addLog(data, message, level);
  save();
  renderAll();
}

function option(text, value) {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = text;
  return element;
}

function cell(text, className = '') {
  const element = document.createElement('span');
  if (className) element.className = className;
  element.textContent = text ?? '—';
  return element;
}

function badge(text, kind) {
  const element = document.createElement('span');
  element.className = `badge ${kind}`;
  element.textContent = text;
  return element;
}

function table(container, rows, emptyText) {
  if (!rows.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = emptyText;
    container.replaceChildren(empty);
    return;
  }
  container.replaceChildren(...rows);
}

function dateTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('th-TH', { dateStyle: 'short', timeStyle: 'short' });
}

function accountFor(id) {
  return data.accounts.find((account) => account.id === id);
}

function accountName(id, fallback = '') {
  return accountFor(id)?.alias || fallback || id;
}

function itemFor(id) {
  return data.items.find((item) => item.id === id);
}

function itemName(id) {
  const item = itemFor(id);
  return item ? item.name : id;
}

function download(filename, text, type = 'text/plain;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function activateView(name) {
  if (!views.includes(name)) name = 'dashboard';
  app.view = name;
  for (const view of views) byId(`view-${view}`).hidden = view !== name;
  document.querySelectorAll('[data-view]').forEach((button) => button.classList.toggle('active', button.dataset.view === name));
  history.replaceState(null, '', `#${name}`);
}

function logEntries(limit = Infinity) {
  return [...data.logs].sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt)).slice(0, limit);
}

function logEntry(entry) {
  const row = document.createElement('div');
  row.className = `log-entry ${entry.level}`;
  const time = document.createElement('time');
  time.textContent = dateTime(entry.createdAt);
  const message = document.createElement('span');
  message.textContent = entry.message;
  row.append(time, message);
  return row;
}

function renderDashboard() {
  const inventory = inventoryReport(data.transactions);
  const pendingJobs = data.queue.filter((item) => item.status === QueueStatus.WAITING || item.status === QueueStatus.APPROVAL).length;
  const pendingApprovals = data.approvals.filter((item) => item.status === ApprovalStatus.PENDING).length;
  byId('metric-accounts').textContent = formatNumber(data.accounts.length, 0);
  byId('metric-active').textContent = formatNumber(data.accounts.filter((account) => account.status === AccountStatus.ACTIVE).length, 0);
  byId('metric-profit').textContent = `${formatNumber(inventory.summary.realizedProfit)} ${CURRENCY}`;
  byId('metric-pending').textContent = formatNumber(pendingJobs + pendingApprovals, 0);
  byId('dashboard-updated').textContent = data.logs.at(-1) ? `อัปเดต ${dateTime(data.logs.at(-1).createdAt)}` : '—';
  const entries = logEntries(8).map(logEntry);
  table(byId('dashboard-log'), entries, 'ยังไม่มี activity');
}

function renderAccounts() {
  byId('account-count').textContent = `${formatNumber(data.accounts.length, 0)} accounts`;
  const rows = data.accounts.map((account) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.dataset.accountToggle = account.id;
    toggle.textContent = account.status === AccountStatus.PAUSED ? 'เปิดใช้' : 'พัก';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.dataset.accountDelete = account.id;
    remove.textContent = 'ลบ';
    actions.append(toggle, remove);
    row.append(cell(account.alias), cell(account.group || '—'), badge(accountStatusText[account.status], account.status), cell(account.note || '—'), actions);
    return row;
  });
  table(byId('accounts-body'), rows, 'นำเข้า CSV/XLSX หรือเพิ่มบัญชีด้วยชื่อ/อีเมลเท่านั้น');
}

function renderQueue() {
  const open = openQueueItem(data);
  byId('queue-count').textContent = `${formatNumber(data.queue.length, 0)} jobs`;
  byId('queue-all').disabled = !data.accounts.some((account) => account.status !== AccountStatus.PAUSED);
  byId('queue-next').disabled = Boolean(open) || !data.queue.some((item) => item.status === QueueStatus.WAITING);
  byId('queue-done').disabled = !open;
  byId('queue-clear').disabled = !data.queue.some((item) => [QueueStatus.DONE, QueueStatus.FAILED, QueueStatus.CANCELLED].includes(item.status));
  const rows = data.queue.map((item, index) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    row.append(cell(index + 1), cell(accountName(item.accountId, item.accountAlias)), cell(item.action), badge(queueStatusText[item.status], item.status), cell(dateTime(item.updatedAt)));
    row.title = item.detail || '';
    return row;
  });
  table(byId('queue-body'), rows, 'กด “เพิ่มบัญชีทั้งหมดเข้าคิว” เพื่อสร้างงาน manual review');
}

function renderApprovals() {
  const pending = data.approvals.filter((approval) => approval.status === ApprovalStatus.PENDING);
  byId('approval-count').textContent = `${formatNumber(pending.length, 0)} pending`;
  const rows = [...data.approvals].sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt)).map((approval) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    if (approval.status === ApprovalStatus.PENDING) {
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.dataset.approve = approval.id;
      approve.textContent = 'อนุมัติแล้ว';
      const reject = document.createElement('button');
      reject.type = 'button';
      reject.className = 'danger';
      reject.dataset.reject = approval.id;
      reject.textContent = 'ปฏิเสธ';
      actions.append(approve, reject);
    }
    row.append(cell(accountName(approval.accountId, approval.accountAlias)), cell(approval.queueId), badge(approvalStatusText[approval.status], approval.status), cell(dateTime(approval.createdAt)), actions);
    return row;
  });
  table(byId('approvals-body'), rows, 'ไม่มีรายการรออนุมัติ');
}

function renderItemSelects() {
  const options = data.items.map((item) => option(item.name, item.id));
  for (const id of ['market-item', 'strategy-item', 'transaction-item']) {
    const element = byId(id);
    const previous = element.value;
    element.replaceChildren(...data.items.map((item) => option(item.name, item.id)));
    if (data.items.some((item) => item.id === previous)) element.value = previous;
  }
  const filter = byId('market-filter');
  filter.replaceChildren(option('ทุก item', 'all'), ...options);
  filter.value = data.items.some((item) => item.id === app.marketFilter) ? app.marketFilter : 'all';
  app.marketFilter = filter.value;
}

function renderItems() {
  byId('item-count').textContent = `${formatNumber(data.items.length, 0)} items`;
  const rows = data.items.map((item) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.dataset.itemDelete = item.id;
    remove.textContent = 'ลบ';
    actions.append(remove);
    row.append(cell(item.name), cell(item.category), cell(item.rarity), cell(item.referenceId || '—'), actions);
    return row;
  });
  table(byId('items-body'), rows, 'เพิ่ม item ที่ต้องการวิเคราะห์ก่อน');
}

function renderMarket() {
  byId('market-count').textContent = `${formatNumber(data.marketSnapshots.length, 0)} snapshots`;
  const selected = app.marketFilter === 'all' ? null : app.marketFilter;
  const snapshots = selected ? snapshotsForItem(data.marketSnapshots, selected) : [...data.marketSnapshots].sort((left, right) => new Date(right.recordedAt) - new Date(left.recordedAt));
  const metrics = selected ? marketMetrics(data.marketSnapshots, selected) : null;
  const metricCards = metrics ? [
    ['Latest buy', `${formatNumber(metrics.latest.buyPrice)} ${CURRENCY}`],
    ['Latest sell', `${formatNumber(metrics.latest.sellPrice)} ${CURRENCY}`],
    ['Spread', `${formatNumber(metrics.spread)} ${CURRENCY}`],
    ['Samples', formatNumber(metrics.samples, 0)],
  ].map(([label, value]) => {
    const card = document.createElement('article');
    card.className = 'metric-card';
    const labelElement = document.createElement('span');
    labelElement.textContent = label;
    const valueElement = document.createElement('strong');
    valueElement.textContent = value;
    card.append(labelElement, valueElement);
    return card;
  }) : [(() => {
    const card = document.createElement('article');
    card.className = 'metric-card';
    card.append(cell('เลือก item เพื่อดู metrics'));
    return card;
  })()];
  byId('market-metrics').replaceChildren(...metricCards);
  const rows = snapshots.map((snapshot) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    row.append(cell(itemName(snapshot.itemId)), cell(formatNumber(snapshot.buyPrice)), cell(formatNumber(snapshot.sellPrice)), cell(formatNumber(snapshot.sellPrice - snapshot.buyPrice)), cell(formatNumber(snapshot.volume, 0)), cell(dateTime(snapshot.recordedAt)));
    return row;
  });
  table(byId('market-body'), rows, 'เพิ่ม item และบันทึก market snapshot');
}

function renderStrategy() {
  byId('strategy-count').textContent = `${formatNumber(data.strategies.length, 0)} strategies`;
  const cards = data.strategies.map((strategy) => {
    const item = itemName(strategy.itemId);
    const snapshot = snapshotsForItem(data.marketSnapshots, strategy.itemId)[0];
    const result = evaluateStrategy(strategy, snapshot);
    const card = document.createElement('article');
    card.className = 'strategy-card';
    const title = document.createElement('h3');
    title.textContent = strategy.name;
    const description = document.createElement('p');
    description.textContent = `${item} · ${result.reason} · expected ${formatNumber(result.expectedProfit)} ${CURRENCY}`;
    const meta = document.createElement('div');
    meta.className = 'strategy-meta';
    meta.append(badge(result.action.toUpperCase(), result.action), cell(`Buy ≤ ${formatNumber(strategy.maxBuyPrice)}`), cell(`Sell ≥ ${formatNumber(strategy.minSellPrice)}`), cell(`Profit ≥ ${formatNumber(strategy.minProfit)}`));
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.dataset.strategyToggle = strategy.id;
    toggle.textContent = strategy.enabled ? 'ปิด' : 'เปิด';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.dataset.strategyDelete = strategy.id;
    remove.textContent = 'ลบ';
    actions.append(toggle, remove);
    card.append(title, description, meta, actions);
    return card;
  });
  table(byId('strategy-results'), cards, 'เพิ่ม strategy เพื่อประเมินสภาพตลาด');
}

function renderInventory() {
  const report = inventoryReport(data.transactions);
  const rows = report.rows.map((row) => {
    const element = document.createElement('div');
    element.className = 'table-row';
    const average = row.quantity > 0 ? row.costBasis / row.quantity : 0;
    element.append(cell(itemName(row.itemId)), cell(formatNumber(row.quantity)), cell(formatNumber(average)), cell(formatNumber(row.costBasis)), cell(formatNumber(row.realizedProfit)));
    return element;
  });
  byId('inventory-count').textContent = `${formatNumber(rows.length, 0)} items${report.summary.oversold ? ' · มีการขายเกินคลัง' : ''}`;
  table(byId('inventory-body'), rows, 'ยังไม่มี inventory เพิ่ม transaction เพื่อคำนวณคลัง');
}

function renderTransactions() {
  byId('transaction-count').textContent = `${formatNumber(data.transactions.length, 0)} records`;
  const rows = [...data.transactions].sort((left, right) => new Date(right.occurredAt) - new Date(left.occurredAt)).map((transaction) => {
    const row = document.createElement('div');
    row.className = 'table-row';
    const actions = document.createElement('div');
    actions.className = 'row-actions';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.dataset.transactionDelete = transaction.id;
    remove.textContent = 'ลบ';
    actions.append(remove);
    row.append(cell(dateTime(transaction.occurredAt)), badge(transaction.type.toUpperCase(), transaction.type), cell(itemName(transaction.itemId)), cell(formatNumber(transaction.quantity)), cell(formatNumber(transaction.unitPrice)), cell(formatNumber(transaction.fee)), actions);
    return row;
  });
  table(byId('transactions-body'), rows, 'ยังไม่มี transaction');
}

function renderReports() {
  const report = inventoryReport(data.transactions);
  const cards = [
    ['Buy volume', `${formatNumber(report.summary.buys)} ${CURRENCY}`],
    ['Sell volume', `${formatNumber(report.summary.sells)} ${CURRENCY}`],
    ['Fees', `${formatNumber(report.summary.fees)} ${CURRENCY}`],
    ['Realized profit', `${formatNumber(report.summary.realizedProfit)} ${CURRENCY}`],
  ].map(([label, value]) => {
    const card = document.createElement('article');
    card.className = 'metric-card';
    card.append(cell(label), (() => { const strong = document.createElement('strong'); strong.textContent = value; return strong; })());
    return card;
  });
  if (report.summary.oversold) {
    const warning = document.createElement('article');
    warning.className = 'metric-card';
    const title = document.createElement('span');
    title.textContent = 'Data warning';
    const value = document.createElement('small');
    value.className = 'report-warning';
    value.textContent = 'มี transaction ขายเกินจำนวนคงคลัง ตรวจข้อมูลก่อนใช้งาน';
    warning.append(title, value);
    cards.push(warning);
  }
  byId('report-metrics').replaceChildren(...cards);
}

function renderLogs() {
  table(byId('logs-body'), logEntries(200).map(logEntry), 'ยังไม่มี log');
}

function renderAll() {
  renderItemSelects();
  renderDashboard();
  renderAccounts();
  renderQueue();
  renderApprovals();
  renderItems();
  renderMarket();
  renderStrategy();
  renderInventory();
  renderTransactions();
  renderReports();
  renderLogs();
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => activateView(button.dataset.view)));

byId('account-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const account = sanitizeAccount({ alias: byId('account-alias').value, group: byId('account-group').value, note: byId('account-note').value, source: 'manual' });
    if (data.accounts.some((item) => item.alias.toLowerCase() === account.alias.toLowerCase())) throw new Error('มีบัญชีนี้อยู่แล้ว');
    change((store) => store.accounts.push(account), `เพิ่มบัญชี ${account.alias}`);
    event.target.reset();
  } catch (error) {
    toast(error.message, 'error');
  }
});

byId('account-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    const rows = await accountRowsFromFile(file);
    const result = mergeAccounts(data.accounts, rows, file.name);
    if (!result.added.length) throw new Error('ไม่พบบัญชีใหม่ หรือมีอยู่แล้วทั้งหมด');
    change((store) => { store.accounts = result.accounts; }, `นำเข้า ${result.added.length} บัญชีจาก ${file.name}${result.skipped.length ? ` · ข้ามซ้ำ ${result.skipped.length}` : ''}`);
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    event.target.value = '';
  }
});

byId('accounts-body').addEventListener('click', (event) => {
  const toggleButton = event.target.closest('[data-account-toggle]');
  const deleteButton = event.target.closest('[data-account-delete]');
  if (toggleButton) {
    const account = accountFor(toggleButton.dataset.accountToggle);
    if (!account) return;
    const status = account.status === AccountStatus.PAUSED ? AccountStatus.ACTIVE : AccountStatus.PAUSED;
    change((store) => { account.status = status; account.updatedAt = new Date().toISOString(); }, `${status === AccountStatus.ACTIVE ? 'เปิดใช้' : 'พัก'} ${account.alias}`);
  }
  if (deleteButton) {
    const account = accountFor(deleteButton.dataset.accountDelete);
    if (!account) return;
    if (!confirm(`ลบ ${account.alias} ออกจากรายการ local?`)) return;
    change((store) => { store.accounts = store.accounts.filter((item) => item.id !== account.id); }, `ลบบัญชี ${account.alias}`, 'warning');
  }
});

byId('export-accounts').addEventListener('click', () => {
  const rows = [['alias', 'group', 'status', 'note', 'created_at'], ...data.accounts.map((account) => [account.alias, account.group, account.status, account.note, account.createdAt])];
  download('ab-accounts.csv', toCsv(rows), 'text/csv;charset=utf-8');
  addLog(data, `Export บัญชี ${data.accounts.length} รายการ โดยไม่รวมข้อมูลลับ`, 'success');
  save();
  renderLogs();
});

byId('queue-all').addEventListener('click', () => {
  const activeIds = new Set(data.queue.filter((item) => item.status === QueueStatus.WAITING || item.status === QueueStatus.APPROVAL).map((item) => item.accountId));
  const jobs = data.accounts
    .filter((account) => account.status !== AccountStatus.PAUSED && !activeIds.has(account.id))
    .map((account) => sanitizeQueueItem({ accountId: account.id, accountAlias: account.alias, action: 'manual_review', detail: 'รอเริ่มงาน' }));
  if (!jobs.length) {
    toast('ไม่มีบัญชีที่พร้อมเข้าคิว', 'error');
    return;
  }
  change((store) => store.queue.push(...jobs), `เพิ่ม ${jobs.length} งานเข้าคิว`);
});

byId('queue-next').addEventListener('click', () => {
  if (openQueueItem(data)) return;
  const item = data.queue.find((job) => job.status === QueueStatus.WAITING);
  if (!item) {
    toast('ไม่มีงานที่รออยู่', 'error');
    return;
  }
  change((store) => {
    item.status = QueueStatus.APPROVAL;
    item.detail = 'รอผู้ใช้ยืนยันจากช่องทางทางการ';
    item.updatedAt = new Date().toISOString();
    store.approvals.push(sanitizeApproval({ accountId: item.accountId, accountAlias: item.accountAlias, queueId: item.id, note: 'Manual confirmation required' }));
  }, `เริ่มงาน ${accountName(item.accountId, item.accountAlias)} และสร้างคำขออนุมัติ`, 'info');
  activateView('approvals');
});

byId('queue-done').addEventListener('click', () => {
  const item = openQueueItem(data);
  if (!item) return;
  if (pendingApprovalForQueue(data, item.id)) {
    toast('งานนี้ต้องบันทึกผล approval ก่อน', 'error');
    activateView('approvals');
    return;
  }
  change((store) => {
    item.status = QueueStatus.DONE;
    item.detail = 'ปิดงานด้วยตนเอง';
    item.updatedAt = new Date().toISOString();
  }, `ปิดงาน ${accountName(item.accountId, item.accountAlias)}`);
});

byId('queue-clear').addEventListener('click', () => {
  const before = data.queue.length;
  change((store) => {
    store.queue = store.queue.filter((item) => item.status === QueueStatus.WAITING || item.status === QueueStatus.APPROVAL);
  }, `ล้างงานที่จบแล้ว ${before - data.queue.length} รายการ`, 'warning');
});

byId('approvals-body').addEventListener('click', (event) => {
  const approveButton = event.target.closest('[data-approve]');
  const rejectButton = event.target.closest('[data-reject]');
  const approvalId = approveButton?.dataset.approve || rejectButton?.dataset.reject;
  const approval = data.approvals.find((item) => item.id === approvalId);
  if (!approval || approval.status !== ApprovalStatus.PENDING) return;
  const approved = Boolean(approveButton);
  change((store) => {
    approval.status = approved ? ApprovalStatus.APPROVED : ApprovalStatus.REJECTED;
    approval.updatedAt = new Date().toISOString();
    const queue = store.queue.find((item) => item.id === approval.queueId);
    if (queue) {
      queue.status = approved ? QueueStatus.DONE : QueueStatus.FAILED;
      queue.detail = approved ? 'ผู้ใช้ยืนยันจากช่องทางทางการแล้ว' : 'ผู้ใช้ปฏิเสธหรือยืนยันไม่สำเร็จ';
      queue.updatedAt = new Date().toISOString();
    }
    const account = store.accounts.find((item) => item.id === approval.accountId);
    if (account) {
      account.status = approved ? AccountStatus.ACTIVE : AccountStatus.REVIEW;
      account.updatedAt = new Date().toISOString();
    }
  }, `${approved ? 'อนุมัติ' : 'ปฏิเสธ'}งานของ ${accountName(approval.accountId, approval.accountAlias)}`, approved ? 'success' : 'warning');
});

byId('item-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const item = sanitizeItem({ name: byId('item-name').value, category: byId('item-category').value, rarity: byId('item-rarity').value, referenceId: byId('item-reference').value });
    if (data.items.some((entry) => entry.name.toLowerCase() === item.name.toLowerCase())) throw new Error('มี item นี้อยู่แล้ว');
    change((store) => store.items.push(item), `เพิ่ม item ${item.name}`);
    event.target.reset();
  } catch (error) {
    toast(error.message, 'error');
  }
});

byId('items-body').addEventListener('click', (event) => {
  const button = event.target.closest('[data-item-delete]');
  if (!button) return;
  const item = itemFor(button.dataset.itemDelete);
  if (!item) return;
  if (data.marketSnapshots.some((entry) => entry.itemId === item.id) || data.transactions.some((entry) => entry.itemId === item.id) || data.strategies.some((entry) => entry.itemId === item.id)) {
    toast('ลบ item ไม่ได้เพราะมีข้อมูลอ้างอิงอยู่', 'error');
    return;
  }
  change((store) => { store.items = store.items.filter((entry) => entry.id !== item.id); }, `ลบ item ${item.name}`, 'warning');
});

byId('market-filter').addEventListener('change', (event) => {
  app.marketFilter = event.target.value;
  renderMarket();
});

byId('market-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const snapshot = sanitizeSnapshot({ itemId: byId('market-item').value, buyPrice: byId('market-buy').value, sellPrice: byId('market-sell').value, volume: byId('market-volume').value || 0, source: byId('market-source').value || 'manual' });
    change((store) => store.marketSnapshots.push(snapshot), `บันทึก market snapshot สำหรับ ${itemName(snapshot.itemId)}`);
    event.target.reset();
  } catch (error) {
    toast(error.message, 'error');
  }
});

byId('market-file').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    const rows = marketRowsFromCsv(await file.text());
    if (!rows.length) throw new Error('ไม่พบข้อมูล market ใน CSV');
    let addedSnapshots = 0;
    let addedItems = 0;
    for (const row of rows) {
      let item = data.items.find((entry) => entry.id === row.item || entry.name.toLowerCase() === String(row.item).toLowerCase() || entry.referenceId === row.item);
      if (!item) {
        item = sanitizeItem({ name: row.item });
        data.items.push(item);
        addedItems++;
      }
      data.marketSnapshots.push(sanitizeSnapshot({ ...row, itemId: item.id }));
      addedSnapshots++;
    }
    addLog(data, `นำเข้า market snapshots ${addedSnapshots} รายการ และ item ใหม่ ${addedItems} รายการจาก ${file.name}`, 'success');
    save();
    renderAll();
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    event.target.value = '';
  }
});

byId('strategy-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const strategy = sanitizeStrategy({ name: byId('strategy-name').value, itemId: byId('strategy-item').value, maxBuyPrice: byId('strategy-max-buy').value, minSellPrice: byId('strategy-min-sell').value, minProfit: byId('strategy-min-profit').value, feePct: byId('strategy-fee').value, quantity: byId('strategy-qty').value });
    change((store) => store.strategies.push(strategy), `เพิ่ม strategy ${strategy.name}`);
    event.target.reset();
    byId('strategy-fee').value = '0';
    byId('strategy-qty').value = '1';
  } catch (error) {
    toast(error.message, 'error');
  }
});

byId('strategy-results').addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-strategy-toggle]');
  const remove = event.target.closest('[data-strategy-delete]');
  if (toggle) {
    const strategy = data.strategies.find((item) => item.id === toggle.dataset.strategyToggle);
    if (strategy) change((store) => { strategy.enabled = !strategy.enabled; }, `${strategy.enabled ? 'ปิด' : 'เปิด'} strategy ${strategy.name}`, 'warning');
  }
  if (remove) {
    const strategy = data.strategies.find((item) => item.id === remove.dataset.strategyDelete);
    if (strategy) change((store) => { store.strategies = store.strategies.filter((item) => item.id !== strategy.id); }, `ลบ strategy ${strategy.name}`, 'warning');
  }
});

byId('evaluate-strategies').addEventListener('click', () => {
  const actionable = data.strategies.filter((strategy) => strategy.enabled).map((strategy) => ({ strategy, result: evaluateStrategy(strategy, snapshotsForItem(data.marketSnapshots, strategy.itemId)[0]) }));
  const count = actionable.filter((entry) => entry.result.action === 'buy' || entry.result.action === 'sell').length;
  addLog(data, `ประเมิน strategy ${actionable.length} รายการ · พบสัญญาณ ${count} รายการ`, count ? 'success' : 'info');
  save();
  renderAll();
  toast(count ? `พบ ${count} strategy ที่เข้าเงื่อนไข` : 'ยังไม่มี strategy ที่เข้าเงื่อนไข', count ? 'success' : 'info');
});

byId('transaction-form').addEventListener('submit', (event) => {
  event.preventDefault();
  try {
    const transaction = sanitizeTransaction({ type: byId('transaction-type').value, itemId: byId('transaction-item').value, quantity: byId('transaction-qty').value, unitPrice: byId('transaction-price').value, fee: byId('transaction-fee').value, note: byId('transaction-note').value });
    change((store) => store.transactions.push(transaction), `บันทึก ${transaction.type} ${formatNumber(transaction.quantity)} ${itemName(transaction.itemId)}`);
    event.target.reset();
    byId('transaction-qty').value = '1';
    byId('transaction-fee').value = '0';
  } catch (error) {
    toast(error.message, 'error');
  }
});

byId('transactions-body').addEventListener('click', (event) => {
  const button = event.target.closest('[data-transaction-delete]');
  if (!button) return;
  const transaction = data.transactions.find((item) => item.id === button.dataset.transactionDelete);
  if (!transaction) return;
  change((store) => { store.transactions = store.transactions.filter((item) => item.id !== transaction.id); }, `ลบ transaction ${transaction.id}`, 'warning');
});

byId('export-report').addEventListener('click', () => {
  const report = inventoryReport(data.transactions);
  const rows = [
    ['metric', 'value'],
    ['buy_volume', report.summary.buys],
    ['sell_volume', report.summary.sells],
    ['fees', report.summary.fees],
    ['realized_profit', report.summary.realizedProfit],
    [],
    ['time', 'type', 'item', 'quantity', 'unit_price', 'fee', 'note'],
    ...data.transactions.map((transaction) => [transaction.occurredAt, transaction.type, itemName(transaction.itemId), transaction.quantity, transaction.unitPrice, transaction.fee, transaction.note]),
  ];
  download('ab-profit-report.csv', toCsv(rows), 'text/csv;charset=utf-8');
  addLog(data, 'Export profit report CSV', 'success');
  save();
  renderLogs();
});

byId('clear-logs').addEventListener('click', () => {
  if (!confirm('ล้าง system logs ในเครื่อง?')) return;
  data.logs = [];
  addLog(data, 'ล้าง system logs แล้ว', 'warning');
  save();
  renderLogs();
});

byId('export-data').addEventListener('click', () => {
  download('ab-trading-manager.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8');
  addLog(data, 'Export local database JSON', 'success');
  save();
  renderLogs();
});

byId('import-data').addEventListener('change', async (event) => {
  const [file] = event.target.files;
  if (!file) return;
  try {
    if (!confirm('Import JSON จะแทนที่ข้อมูล local ปัจจุบันทั้งหมด ต้องการต่อหรือไม่')) return;
    const imported = sanitizeData(JSON.parse(await file.text()));
    change((store) => Object.assign(store, imported), `Import local database จาก ${file.name}`, 'warning');
  } catch (error) {
    toast(error.message, 'error');
  } finally {
    event.target.value = '';
  }
});

activateView(location.hash.slice(1));
renderAll();

if ('serviceWorker' in navigator && ['http:', 'https:'].includes(location.protocol)) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
