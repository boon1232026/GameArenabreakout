#!/usr/bin/env node
// AB Bot — farm driver. Mac is the brain: pulls screenshots from the phone's
// control server, analyses them, sends tap/text/key commands, and loops
// accounts: login -> buy profitable items -> logout -> next account.
// Commands: status | shot [name] | watch | accounts | step <name> | run
// Config: copy bot/farm.config.example.json -> bot/farm.config.local.json

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, regionDiff, avgColor } from './png.mjs';

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const captureDir = path.join(baseDir, 'captures');
const templateDir = path.join(baseDir, 'templates');

function loadConfig() {
  const example = JSON.parse(readFileSync(path.join(baseDir, 'farm.config.example.json'), 'utf8'));
  const localPath = path.join(baseDir, 'farm.config.local.json');
  if (!existsSync(localPath)) return example;
  return { ...example, ...JSON.parse(readFileSync(localPath, 'utf8')) };
}

const config = loadConfig();
const host = config.phoneHost;
const log = (m) => console.log(`[${new Date().toLocaleTimeString('th-TH')}] ${m}`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, route, body) {
  const res = await fetch(`http://${host}${route}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${route} -> ${res.status}`);
  const type = res.headers.get('content-type') || '';
  return type.includes('png') || type.includes('octet') ? Buffer.from(await res.arrayBuffer()) : res.json();
}

const get = (route) => api('GET', route);
const post = (route, body) => api('POST', route, body || {});

async function screenshot() {
  const buf = await get('/screenshot.png');
  return { raw: buf, img: decodePng(buf) };
}

async function runSteps(name, vars = {}) {
  const steps = config.steps[name];
  if (!steps) throw new Error(`ไม่มี step "${name}" ใน config`);
  for (const step of steps) {
    await runAction(step, vars);
  }
}

async function runAction(step, vars) {
  if (step.wait) { await sleep(step.wait); return; }
  if (step.tap) { await post('/tap', { x: step.tap[0], y: step.tap[1] }); log(`tap ${step.tap}`); return; }
  if (step.swipe) { await post('/swipe', { x1: step.swipe[0], y1: step.swipe[1], x2: step.swipe[2], y2: step.swipe[3], ms: step.swipe[4] || 400 }); return; }
  if (step.key) { await post('/key', { code: step.key }); return; }
  if (step.text !== undefined) {
    const value = String(step.text).replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
    await post('/text', { value });
    return;
  }
  if (step.shot) {
    const { raw } = await screenshot();
    mkdirSync(captureDir, { recursive: true });
    const file = path.join(captureDir, `${step.shot}-${Date.now()}.png`);
    writeFileSync(file, raw);
    log(`shot -> ${file}`);
    return;
  }
  if (step.waitColor) {
    const [x, y, w, h] = step.waitColor.region;
    const deadline = Date.now() + (step.waitColor.timeoutMs || 15000);
    while (Date.now() < deadline) {
      const { img } = await screenshot();
      const [r, g, b] = avgColor(img, x, y, w, h);
      const [tr, tg, tb] = step.waitColor.rgb;
      const tol = step.waitColor.tol ?? 30;
      if (Math.abs(r - tr) < tol && Math.abs(g - tg) < tol && Math.abs(b - tb) < tol) return;
      await sleep(800);
    }
    throw new Error('waitColor timeout');
  }
  if (step.waitTemplate) {
    const tplFile = path.join(templateDir, step.waitTemplate.file);
    const tpl = decodePng(readFileSync(tplFile));
    const deadline = Date.now() + (step.waitTemplate.timeoutMs || 15000);
    const [x, y] = step.waitTemplate.at;
    const maxDiff = step.waitTemplate.maxDiff ?? 25;
    while (Date.now() < deadline) {
      const { img } = await screenshot();
      const diff = regionDiff(img, tpl, x, y);
      if (diff <= maxDiff) return;
      await sleep(800);
    }
    throw new Error(`waitTemplate ${step.waitTemplate.file} timeout`);
  }
  if (step.launch) { await post('/launch', { pkg: step.launch }); return; }
  throw new Error(`unknown step: ${JSON.stringify(step)}`);
}

async function readPriceAt(region) {
  // เติม templates/digits/0-9.png แล้วเปิดใช้ — ตอนนี้คืน null ถ้าไม่มี template
  const dir = path.join(templateDir, 'digits');
  if (!existsSync(dir)) return null;
  const templates = [];
  for (const f of readdirSync(dir).sort()) {
    templates.push({ digit: parseInt(f, 10), img: decodePng(readFileSync(path.join(dir, f))) });
  }
  const { img } = await screenshot();
  const [x, y, w] = region;
  let digits = '';
  for (let dx = 0; dx < w; dx++) {
    for (const t of templates) {
      if (t.img.width + dx > w) break;
      if (regionDiff(img, t.img, x + dx, y) < 20) { digits += String(t.digit); dx += t.img.width - 1; break; }
    }
  }
  return digits ? Number(digits) : null;
}

async function waitScreen(indicators, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await get('/status').catch(() => null);
    if (status?.lastText && indicators.some((t) => status.lastText.toLowerCase().includes(t))) return true;
    const acc = status?.engine;
    if (acc === 'DONE') return true;
    if (acc === 'FAILED') return false;
    await sleep(1500);
  }
  return false;
}

async function loginAccount(account) {
  log(`login ${account.email}`);
  await post('/login', {
    method: config.defaultMethod || 'email',
    email: account.email,
    password: account.password,
  });
  const ok = await waitScreen(config.loginIndicators.map((s) => s.toLowerCase()), 120000);
  if (!ok) throw new Error('login ไม่สำเร็จในเวลาที่กำหนด');
  log('เข้าเกมแล้ว');
}

async function buyProfitableItems() {
  for (const rule of config.buyRules) {
    await runSteps('openMarket');
    await runSteps('searchItem', { item: rule.item });
    let price = null;
    if (config.priceRegion) price = await readPriceAt(config.priceRegion);
    if (price === null) {
      if (config.enforceProfitCheck) {
        log(`อ่านราคา ${rule.item} ไม่ได้ — ข้าม (ตั้ง digit templates ก่อน)`);
        continue;
      }
      log(`ไม่มีข้อมูลราคา — ซื้อ ${rule.item} ตาม rule (profit check ปิดอยู่)`);
    } else {
      log(`${rule.item} ราคา ${price}`);
      if (price > rule.maxBuy) { log('ราคาเกินเพดาน — ข้าม'); continue; }
    }
    await runSteps('buyAtPrice', rule);
    log(`ซื้อ ${rule.item} x${rule.qty || 1}`);
  }
}

async function runFarm() {
  const accounts = JSON.parse(readFileSync(path.join(baseDir, config.accountsFile), 'utf8'));
  const progressPath = path.join(baseDir, config.progressFile);
  const progress = existsSync(progressPath) ? JSON.parse(readFileSync(progressPath, 'utf8')) : {};
  const todo = accounts.filter((a) => !progress[a.email]?.done);
  log(`${todo.length}/${accounts.length} บัญชีที่ต้องทำ`);
  for (const account of todo) {
    try {
      await loginAccount(account);
      await buyProfitableItems();
      await runSteps('logout');
      progress[account.email] = { done: true, at: new Date().toISOString() };
      log(`เสร็จ ${account.email}`);
    } catch (error) {
      progress[account.email] = { done: false, error: error.message, at: new Date().toISOString() };
      log(`พลาด ${account.email}: ${error.message}`);
    }
    writeFileSync(progressPath, JSON.stringify(progress, null, 2));
    await sleep(3000);
  }
  log('ครบทุกบัญชีแล้ว');
}

const [cmd, ...rest] = process.argv.slice(2);
try {
  switch (cmd) {
    case 'status': console.log(JSON.stringify(await get('/status'), null, 2)); break;
    case 'shot': {
      const { raw } = await screenshot();
      mkdirSync(captureDir, { recursive: true });
      const file = path.join(captureDir, `${rest[0] || 'shot'}-${Date.now()}.png`);
      writeFileSync(file, raw);
      log(`saved ${file}`);
      break;
    }
    case 'watch': {
      mkdirSync(captureDir, { recursive: true });
      for (let i = 0; i < 60; i++) {
        const { raw } = await screenshot();
        writeFileSync(path.join(captureDir, `watch-${String(i).padStart(3, '0')}.png`), raw);
        await sleep(2000);
      }
      break;
    }
    case 'accounts': {
      const accounts = JSON.parse(readFileSync(path.join(baseDir, config.accountsFile), 'utf8'));
      console.log(await post('/accounts', { accounts, method: config.defaultMethod }));
      break;
    }
    case 'step': await runSteps(rest[0]); break;
    case 'login-test': {
      const accounts = JSON.parse(readFileSync(path.join(baseDir, config.accountsFile), 'utf8'));
      await loginAccount(accounts[0]);
      break;
    }
    case 'run': await runFarm(); break;
    default:
      console.log('Usage: node bot/farm.mjs <status|shot [name]|watch|accounts|step <name>|login-test|run>');
      process.exit(cmd ? 1 : 0);
  }
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  process.exit(1);
}
