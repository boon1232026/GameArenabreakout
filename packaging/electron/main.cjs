const { app, BrowserWindow, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const http = require('node:http');

const PORT = 8791;
let botProc = null;

// โหมด captcha: บอท spawn แอพตัวเองด้วย --ab-captcha-url เพื่อใช้เป็น browser
// ที่ขับผ่าน CDP ได้ (ไม่ต้องพึ่ง Chrome) — แยก user-data-dir ไม่ชนโปรไฟล์แอพหลัก
const argVal = (k) => process.argv.find((a) => a.startsWith(k))?.slice(k.length);
const CAPTCHA_URL = argVal('--ab-captcha-url=');
const UDD = argVal('--user-data-dir=');
if (UDD) { try { app.setPath('userData', UDD); } catch {} }

// คัดลอกโค้ดบอท + catalog ไปไว้ userData/bot — ไฟล์ .json ของผู้ใช้ (config/บัญชี/ผลลัพธ์) เก็บแยกไม่ทับ
function ensureBotDir() {
  if (!app.isPackaged) return path.join(__dirname, '../../bot'); // dev: รันจาก repo ตรง ๆ
  const src = path.join(process.resourcesPath, 'bot');
  const dest = path.join(app.getPath('userData'), 'bot');
  fs.mkdirSync(dest, { recursive: true });
  for (const f of fs.readdirSync(src)) {
    if (!f.endsWith('.mjs') && f !== 'items.json' && f !== 'mobilenet_v3_small.tflite') continue;
    fs.copyFileSync(path.join(src, f), path.join(dest, f));
  }
  return dest;
}

function startBot() {
  const botDir = ensureBotDir();
  botProc = spawn(process.execPath, [path.join(botDir, 'dashboard.mjs')], {
    cwd: path.dirname(botDir), // arena.mjs อ้าง path 'bot/...' จาก cwd
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', AB_DASH_PORT: String(PORT), AB_APP_BIN: process.execPath },
    stdio: 'ignore',
  });
  botProc.on('exit', () => { botProc = null; });
}

function waitForBot(tries = 60) {
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get({ host: '127.0.0.1', port: PORT, path: '/api/state', timeout: 800 }, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        req.destroy();
        if (--tries <= 0) reject(new Error('bot dashboard not responding'));
        else setTimeout(tick, 500);
      });
      req.on('timeout', () => req.destroy());
    };
    tick();
  });
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 360,
    minHeight: 620,
    title: 'AB Arena Bot',
    backgroundColor: '#0f1420',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  window.loadURL(`http://127.0.0.1:${PORT}/`);
}

app.whenReady().then(async () => {
  if (CAPTCHA_URL) {
    const w = new BrowserWindow({ width: 680, height: 980, title: 'CAPTCHA', backgroundColor: '#24192e' });
    w.loadURL(CAPTCHA_URL);
    return;
  }
  startBot();
  try { await waitForBot(); } catch (e) { console.error(e); }
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => { try { botProc?.kill(); } catch {} });

app.on('window-all-closed', () => {
  if (CAPTCHA_URL || process.platform !== 'darwin') app.quit();
});
