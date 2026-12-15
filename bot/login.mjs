#!/usr/bin/env node
// AB Bot — auto-login driver for Arena Breakout via adb.
// Commands: devices | connect <ip[:port]> | launch | status | dump | login
// Config: copy bot/config.example.json -> bot/config.local.json and fill credentials.

import { execFileSync, execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const baseDir = path.dirname(fileURLToPath(import.meta.url));
const artifactDir = path.join(baseDir, 'run-artifacts');

function loadConfig() {
  const example = JSON.parse(readFileSync(path.join(baseDir, 'config.example.json'), 'utf8'));
  const localPath = path.join(baseDir, 'config.local.json');
  if (!existsSync(localPath)) return example;
  const local = JSON.parse(readFileSync(localPath, 'utf8'));
  return { ...example, ...local, credentials: { ...example.credentials, ...local.credentials }, ui: { ...example.ui, ...local.ui } };
}

const config = loadConfig();
const adb = path.resolve(baseDir, config.adbPath);
const serialFlag = config.deviceSerial ? ['-s', config.deviceSerial] : [];

const log = (message) => console.log(`[${new Date().toLocaleTimeString('th-TH')}] ${message}`);
const fail = (message) => { console.error(`ERROR: ${message}`); process.exit(1); };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function shell(args, { allowFail = false } = {}) {
  try {
    const { stdout } = await run(adb, [...serialFlag, ...args], { maxBuffer: 16 * 1024 * 1024 });
    return stdout;
  } catch (error) {
    if (allowFail) return error.stdout || '';
    throw new Error(`adb ${args.join(' ')} -> ${error.message}`);
  }
}

async function devices() {
  const out = await run(adb, ['devices', '-l']).then((r) => r.stdout).catch(() => '');
  return out.split('\n').slice(1).map((line) => line.trim()).filter((line) => line && line.endsWith('device'));
}

async function ensureDevice() {
  if (config.deviceHost) {
    await run(adb, ['connect', config.deviceHost]).catch(() => {});
    await sleep(1500);
  }
  const list = await devices();
  if (!list.length) fail('ไม่พบอุปกรณ์ — เสียบสาย data และเปิด USB debugging ก่อน');
  log(`device: ${list[0]}`);
}

async function dumpUi() {
  const remote = '/sdcard/ab_bot_ui.xml';
  await shell(['shell', 'uiautomator', 'dump', remote], { allowFail: true });
  const xml = await shell(['shell', 'cat', remote]);
  if (!xml || !xml.includes('<node')) return { xml: '', nodes: [] };
  const nodes = [];
  const nodeRe = /<node\b[^>]*>/g;
  const attrRe = /([\w-]+)="([^"]*)"/g;
  let match;
  while ((match = nodeRe.exec(xml))) {
    const attrs = {};
    let attr;
    while ((attr = attrRe.exec(match[0]))) attrs[attr[1]] = attr[2];
    const bounds = /\[(\d+),(\d+)\]\[(\d+),(\d+)\]/.exec(attrs.bounds || '');
    if (!bounds) continue;
    nodes.push({
      text: attrs.text || '',
      desc: attrs['content-desc'] || '',
      resId: attrs['resource-id'] || '',
      cls: attrs.class || '',
      clickable: attrs.clickable === 'true',
      editable: /EditText|AutoComplete/.test(attrs.class || ''),
      x: (Number(bounds[1]) + Number(bounds[3])) / 2,
      y: (Number(bounds[2]) + Number(bounds[4])) / 2,
    });
  }
  return { xml, nodes };
}

const normalize = (value) => value.trim().toLowerCase();
const textOf = (node) => normalize(`${node.text} ${node.desc}`);
const contains = (node, needle) => textOf(node).includes(normalize(needle));

function findNode(nodes, needles, { clickableOnly = false } = {}) {
  const list = Array.isArray(needles) ? needles : [needles];
  const hit = nodes.find((node) => (!clickableOnly || node.clickable || node.editable) && list.some((needle) => contains(node, needle)));
  return hit || null;
}

async function tap(x, y) {
  await shell(['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
}

async function tapNode(node) {
  log(`tap "${node.text || node.desc}" @${Math.round(node.x)},${Math.round(node.y)}`);
  await tap(node.x, node.y);
}

function escapeInput(value) {
  return `'${value.replace(/'/g, `'\\''`).replace(/ /g, '%s')}'`;
}

async function typeText(value) {
  await shell(['shell', 'input', 'text', escapeInput(value)]);
}

async function saveArtifacts(nodes, xml) {
  mkdirSync(artifactDir, { recursive: true });
  if (xml) writeFileSync(path.join(artifactDir, 'ui.xml'), xml);
  try {
    const shot = execFileSync(adb, [...serialFlag, 'exec-out', 'screencap', '-p'], { maxBuffer: 64 * 1024 * 1024 });
    writeFileSync(path.join(artifactDir, 'screen.png'), shot);
  } catch { /* screenshot is best-effort */ }
  const lines = nodes.map((n) => `[${n.clickable ? 'C' : ' '}${n.editable ? 'E' : ' '}] "${n.text}" desc="${n.desc}" @${Math.round(n.x)},${Math.round(n.y)}`).join('\n');
  writeFileSync(path.join(artifactDir, 'nodes.txt'), lines);
  log(`saved artifacts -> ${artifactDir}`);
}

async function dismissDialogs(nodes) {
  const hit = findNode(nodes, config.ui.confirmTexts, { clickableOnly: true });
  if (hit && !config.ui.loginIndicators.some((needle) => contains(hit, needle))) {
    await tapNode(hit);
    return true;
  }
  return false;
}

async function doMethodLogin(nodes) {
  const method = config.credentials.method;
  const buttonTexts = config.ui.methodButtons[method] || [];
  const button = findNode(nodes, buttonTexts, { clickableOnly: true });
  if (!button) return false;
  await tapNode(button);
  return true;
}

async function handleAccountChooser(nodes) {
  const inChooser = config.ui.accountChooserHints.some((hint) => nodes.some((node) => contains(node, hint)));
  if (!inChooser) return false;
  const wanted = config.credentials.account && findNode(nodes, [config.credentials.account]);
  const account = wanted || nodes.find((node) => node.text.includes('@')) || findNode(nodes, config.ui.confirmTexts, { clickableOnly: true });
  if (account) await tapNode(account);
  return true;
}

async function fillCredentials(nodes) {
  const fields = nodes.filter((node) => node.editable);
  if (!fields.length) return false;
  fields.sort((a, b) => a.y - b.y);
  const email = config.credentials.email;
  const password = config.credentials.password;
  const [first, second] = fields;
  if (first && email) {
    await tapNode(first);
    await sleep(400);
    await typeText(email);
    await shell(['shell', 'input', 'keyevent', '111'], { allowFail: true });
  }
  if (second && password) {
    await tapNode(second);
    await sleep(400);
    await typeText(password);
    await shell(['shell', 'input', 'keyevent', '111'], { allowFail: true });
  } else if (password && fields.length === 1 && /pass|รหัส/i.test(`${first.desc} ${first.resId}`)) {
    await tapNode(first);
    await sleep(400);
    await typeText(password);
  }
  const submit = findNode(nodes, [...config.ui.confirmTexts, 'log in', 'sign in', 'เข้าสู่ระบบ'], { clickableOnly: true });
  if (submit) await tapNode(submit);
  return true;
}

async function login() {
  await ensureDevice();
  const pkg = config.gamePackage;
  const installed = await shell(['shell', 'pm', 'list', 'packages', pkg]);
  if (!installed.includes(pkg)) fail(`ไม่พบเกม ${pkg} ในเครื่อง`);

  log(`launch ${pkg}`);
  await shell(['shell', 'monkey', '-p', pkg, '-c', 'android.intent.category.LAUNCHER', '1'], { allowFail: true });

  const deadline = Date.now() + config.loginTimeoutMs;
  let stuckSince = Date.now();
  let lastSignature = '';
  while (Date.now() < deadline) {
    const { xml, nodes } = await dumpUi();
    const signature = nodes.map((n) => `${n.text}|${n.desc}`).join(';');
    if (signature !== lastSignature) { lastSignature = signature; stuckSince = Date.now(); }

    if (config.ui.loggedInIndicators.some((needle) => nodes.some((node) => contains(node, needle)))) {
      log('เข้าสู่ระบบสำเร็จ — พบหน้าจอในเกม');
      await saveArtifacts(nodes, xml);
      return;
    }

    const onLoginScreen = config.ui.loginIndicators.some((needle) => nodes.some((node) => contains(node, needle)));
    if (await handleAccountChooser(nodes)) {
      log('เลือกบัญชีใน account chooser');
    } else if (nodes.some((node) => node.editable)) {
      log('พบช่องกรอกข้อมูล — กรอก credentials');
      await fillCredentials(nodes);
    } else if (onLoginScreen) {
      log('พบหน้าจอ login — เลือก method ' + config.credentials.method);
      if (!(await doMethodLogin(nodes))) await dismissDialogs(nodes);
    } else {
      await dismissDialogs(nodes);
    }

    if (Date.now() - stuckSince > 30000 && config.fallbackTaps.length) {
      for (const [x, y] of config.fallbackTaps) { await tap(x, y); await sleep(800); }
      stuckSince = Date.now();
    }
    await sleep(config.pollIntervalMs);
  }
  const { xml, nodes } = await dumpUi();
  await saveArtifacts(nodes, xml);
  fail('หมดเวลา login — ดู bot/run-artifacts/ เพื่อปรับ config');
}

async function status() {
  await ensureDevice();
  const focus = await shell(['shell', 'dumpsys', 'window'], { allowFail: true });
  const line = focus.split('\n').find((l) => l.includes('mCurrentFocus')) || '';
  log(`foreground: ${line.trim() || 'unknown'}`);
  const { nodes } = await dumpUi();
  const onLogin = config.ui.loginIndicators.some((needle) => nodes.some((node) => contains(node, needle)));
  const inGame = config.ui.loggedInIndicators.some((needle) => nodes.some((node) => contains(node, needle)));
  log(`login screen: ${onLogin} | in-game: ${inGame} | nodes: ${nodes.length}`);
}

async function dumpCommand() {
  await ensureDevice();
  const { xml, nodes } = await dumpUi();
  await saveArtifacts(nodes, xml);
  log(`dumped ${nodes.length} nodes`);
}

const [command, ...rest] = process.argv.slice(2);
try {
  switch (command) {
    case 'devices': console.log((await devices()).join('\n') || '(none)'); break;
    case 'connect': {
      const host = rest[0] || config.deviceHost;
      if (!host) fail('ใส่ ip[:port] เช่น node bot/login.mjs connect 192.168.43.1:5555');
      console.log((await run(adb, ['connect', host])).stdout.trim());
      break;
    }
    case 'launch': await ensureDevice(); await shell(['shell', 'monkey', '-p', config.gamePackage, '-c', 'android.intent.category.LAUNCHER', '1']); log('launched'); break;
    case 'status': await status(); break;
    case 'dump': await dumpCommand(); break;
    case 'login': await login(); break;
    default:
      console.log('Usage: node bot/login.mjs <devices|connect <ip[:port]>|launch|status|dump|login>');
      process.exit(command ? 1 : 0);
  }
} catch (error) {
  fail(error.message);
}
