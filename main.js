'use strict';
const { app, BrowserWindow, ipcMain, shell, clipboard, dialog, Notification, Menu, Tray, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const https = require('https');

const APP_VERSION = '1.2.2';
// UI sederhana: matikan akselerasi hardware supaya tidak layar hitam
// di PC dengan driver GPU bermasalah (terjadi di PC user 2026-12-17).
app.disableHardwareAcceleration();
let mainWindow = null;

/* ---------- Pembaruan: model AkunHub ----------
   JANGAN baca owner/repo dari package.json field "build": electron-builder
   membuangnya dari aplikasi terpasang. electron-updater membaca
   app-update.yml di process.resourcesPath; kita baca file yang sama,
   fallback konstanta hardcoded. */
const UPDATE_FALLBACK = { owner: '369isme', repo: 'TempMail' };
function readUpdateConfig() {
  try {
    const ymlPath = path.join(process.resourcesPath || '', 'app-update.yml');
    const yml = fs.readFileSync(ymlPath, 'utf8');
    const owner = (yml.match(/^owner:\s*(\S+)\s*$/m) || [])[1];
    const repo = (yml.match(/^repo:\s*(\S+)\s*$/m) || [])[1];
    if (owner && repo) return { owner, repo };
  } catch (e) { /* mode pengembangan: pakai fallback */ }
  return UPDATE_FALLBACK;
}
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch (e) { autoUpdater = null; }
let updateAvailableInfo = null;
let updateManual = false;
function sendUpdateStatus(state, extra) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update-status', Object.assign({ state, manual: updateManual }, extra || {}));
  }
}
function setupUpdater() {
  if (!autoUpdater) return;
  autoUpdater.autoDownload = false; /* unduh hanya setelah user menekan Update */
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('update-available', (info) => {
    updateAvailableInfo = info;
    sendUpdateStatus('available', { version: info && info.version });
  });
  autoUpdater.on('update-not-available', () => sendUpdateStatus('up-to-date', { version: APP_VERSION }));
  autoUpdater.on('download-progress', (prog) =>
    sendUpdateStatus('downloading', { percent: Math.round((prog && prog.percent) || 0), version: updateAvailableInfo && updateAvailableInfo.version }));
  autoUpdater.on('update-downloaded', (info) =>
    sendUpdateStatus('downloaded', { version: (info && info.version) || (updateAvailableInfo && updateAvailableInfo.version) }));
  autoUpdater.on('error', (err) => {
    const cfg = readUpdateConfig();
    sendUpdateStatus('error', {
      message: 'Gagal mengecek pembaruan ke GitHub ' + cfg.owner + '/' + cfg.repo +
        '. Rilis mungkin belum diterbitkan atau internet sedang bermasalah.' +
        (err && err.message ? ' (' + String(err.message).slice(0, 140) + ')' : '')
    });
  });
}
ipcMain.handle('update-check', async (_e, manual) => {
  updateManual = !!manual;
  if (!autoUpdater) return { state: 'error', message: 'Auto-update tidak tersedia di build ini.' };
  if (!app.isPackaged) {
    return { state: 'error', message: 'Mode pengembangan: pembaruan hanya bekerja di aplikasi terpasang (rilis GitHub ' + UPDATE_FALLBACK.owner + '/' + UPDATE_FALLBACK.repo + ').' };
  }
  try {
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('GitHub tidak menjawab dalam 25 detik.')), 25000));
    await Promise.race([autoUpdater.checkForUpdates(), timeout]);
    return { ok: true };
  } catch (err) {
    return { state: 'error', message: 'Gagal mengecek pembaruan: ' + (err && err.message ? err.message : 'rilis belum diterbitkan / tidak ada internet.') };
  }
});
ipcMain.handle('update-download', async () => {
  if (!autoUpdater || !updateAvailableInfo) return { ok: false, error: 'Belum ada pembaruan yang tersedia untuk diunduh.' };
  try { await autoUpdater.downloadUpdate(); return { ok: true }; }
  catch (err) { return { ok: false, error: 'Unduhan pembaruan gagal: ' + (err && err.message ? err.message : 'coba lagi.') }; }
});
ipcMain.handle('update-install', async () => {
  if (!autoUpdater) return { ok: false, error: 'Auto-update tidak tersedia di build ini.' };
  /* Data aplikasi (alamat/folder/email di userData) tidak tersentuh installer. */
  setImmediate(() => autoUpdater.quitAndInstall(false, true));
  return { ok: true };
});

/* ---------- Bridge API (Mail.tm tanpa CORS: request dari main process) ---------- */
function httpsRequest(method, url, headers, body, redirects) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method, headers, timeout: 30000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) {
        res.resume();
        resolve(httpsRequest(method === 'POST' && res.statusCode === 303 ? 'GET' : method,
          new URL(res.headers.location, url).toString(), headers, body, redirects + 1));
        return;
      }
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          text: buf.toString('utf8'),
          base64: buf.toString('base64'),
          contentType: res.headers['content-type'] || ''
        });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
ipcMain.handle('bridge-api', async (_e, method, url, headersJson, body) => {
  if (!/^https:\/\/(api\.mail\.tm|api\.mail\.gw|api\.github\.com|cwavsrbayepsydttfgpy\.supabase\.co|neverla\.web\.id|api\.internal\.temp-mail\.io)\//.test(String(url))) {
    throw new Error('URL API tidak diizinkan.');
  }
  let headers = {};
  try { headers = JSON.parse(headersJson || '{}'); } catch (e) { headers = {}; }
  headers['User-Agent'] = 'TempMail/' + APP_VERSION + ' (Windows)';
  if (body) headers['Content-Length'] = Buffer.byteLength(body);
  return httpsRequest(method || 'GET', String(url), headers, body || '', 0);
});

/* ---------- Bridge umum ---------- */
ipcMain.handle('bridge-copy', (_e, text) => { clipboard.writeText(String(text || '')); return true; });
ipcMain.handle('bridge-open', (_e, url) => {
  if (/^https?:\/\//i.test(String(url))) shell.openExternal(String(url));
  return true;
});
ipcMain.handle('bridge-notify', (_e, title, body) => {
  try {
    if (Notification.isSupported()) new Notification({ title: String(title), body: String(body) }).show();
  } catch (e) { /* abaikan */ }
  return true;
});
ipcMain.handle('bridge-save-file', async (_e, name, base64) => {
  const safe = String(name || 'file').replace(/[\\/:*?"<>|]/g, '_');
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Simpan file',
    defaultPath: path.join(app.getPath('downloads'), safe)
  });
  if (result.canceled || !result.filePath) return { ok: false, error: 'Penyimpanan dibatalkan.' };
  fs.writeFileSync(result.filePath, Buffer.from(String(base64 || ''), 'base64'));
  return { ok: true, path: result.filePath };
});

/* ---------- System tray (opsional, default mati) ---------- */
let tray = null;
let trayEnabled = false;
let isQuitting = false;
function setTray(enabled) {
  trayEnabled = !!enabled;
  if (trayEnabled && !tray) {
    try {
      const icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 32, height: 32 });
      tray = new Tray(icon);
      tray.setToolTip('Temp Mail — mengecek email di latar');
      tray.setContextMenu(Menu.buildFromTemplate([
        { label: 'Buka Temp Mail', click: () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } else createWindow(); } },
        { label: 'Cek Semua Alamat', click: () => { if (mainWindow) mainWindow.webContents.send('tray-check-all'); } },
        { type: 'separator' },
        { label: 'Keluar', click: () => { isQuitting = true; app.quit(); } }
      ]));
      tray.on('click', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } else createWindow(); });
    } catch (e) { tray = null; trayEnabled = false; }
  } else if (!trayEnabled && tray) {
    tray.destroy(); tray = null;
  }
  return trayEnabled;
}
ipcMain.handle('bridge-set-tray', (_e, enabled) => setTray(enabled));

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280, height: 800, minWidth: 380, minHeight: 560,
    backgroundColor: '#050607',
    title: 'Temp Mail',
    icon: path.join(__dirname, 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  Menu.setApplicationMenu(null);
  mainWindow.loadFile(path.join(__dirname, 'www', 'index.html'));
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.on('close', (e) => {
    if (trayEnabled && !isQuitting) { e.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); }
  });
  app.whenReady().then(() => {
    setupUpdater();
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('before-quit', () => { isQuitting = true; });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !trayEnabled) app.quit(); });
}
