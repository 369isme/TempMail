'use strict';
/* Screenshot UI Temp Mail ukuran PC (1280x800) dan HP (390x844) memakai
   Electron headless. Data contoh disuntikkan ke IndexedDB khusus sesi
   screenshot ini (bukan data aplikasi user). */
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

const argDir = process.argv.slice(2).filter((a) => !a.startsWith('-')).pop();
const outDir = argDir ? path.resolve(argDir) : path.join(__dirname, '..', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const seedScript = `
(async () => {
  const open = indexedDB.open('tempmail-db', 1);
  const db = await new Promise((res, rej) => { open.onsuccess = () => res(open.result); open.onerror = () => rej(open.error); });
  const put = (store, val) => new Promise((res, rej) => {
    const tx = db.transaction(store, 'readwrite');
    tx.objectStore(store).put(val);
    tx.oncomplete = res; tx.onerror = () => rej(tx.error);
  });
  const now = new Date().toISOString();
  await put('folders', { id: 'f-x', name: 'X', color: '#db2777', createdAt: now });
  await put('folders', { id: 'f-game', name: 'Game', color: '#14b8a6', createdAt: now });
  await put('inboxes', { id: 'in1', provider: 'mailtm', address: 'bintang.senja482@euploading.com', password: 'x', accountId: 'a1', token: null, folderId: 'f-x', note: 'dipakai login X', createdAt: now, lastCheckedAt: now, status: 'ok', statusMsg: '' });
  await put('inboxes', { id: 'in2', provider: 'mailgw', address: 'kopi.hujan117@maxamba.com', password: 'x', accountId: 'a2', token: null, folderId: 'f-game', note: 'daftar game', createdAt: now, lastCheckedAt: now, status: 'ok', statusMsg: '' });
  await put('inboxes', { id: 'in3', provider: 'mailtm', address: 'langit.ombak905@euploading.com', password: 'x', accountId: 'a3', token: null, folderId: null, note: '', createdAt: now, lastCheckedAt: null, status: 'unknown', statusMsg: '' });
  const msgs = [
    { serverId: 'm1', fromName: 'X', fromAddr: 'verify@x.com', subject: 'Kode verifikasi X kamu: 483920', intro: 'Masukkan kode ini untuk menyelesaikan login. Kode berlaku 10 menit.', seen: false, codes: ['483920'], text: 'Halo,\\n\\nKode verifikasi kamu adalah 483920.\\nJangan bagikan kode ini ke siapa pun.\\n\\nSalam, Tim X' },
    { serverId: 'm2', fromName: 'GitHub', fromAddr: 'noreply@github.com', subject: '[GitHub] Please verify your email address', intro: 'Please verify your email address to complete your account setup.', seen: true, codes: [], text: 'Please verify your email address: https://github.com/verify/example' },
    { serverId: 'm3', fromName: 'Steam', fromAddr: 'noreply@steampowered.com', subject: 'Steam Guard code: K7P2X', intro: 'Your Steam Guard code is K7P2X.', seen: false, codes: ['K7P2X'], text: 'Your Steam Guard code is K7P2X.' }
  ];
  for (const m of msgs) {
    await put('messages', Object.assign({
      key: 'in1|' + m.serverId, inboxId: 'in1', date: now, hasAttachments: false,
      attachments: [], html: [], archived: true, archivedAt: now
    }, m));
  }
  localStorage.setItem('tm-active-inbox', 'in1');
  return 'seeded';
})()`;

async function shoot(win, name) {
  await new Promise((r) => setTimeout(r, 900));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, name), img.toPNG());
  console.log('saved', name);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  console.log('electron ready');
  const win = new BrowserWindow({
    width: 1280, height: 800, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false }
  });
  win.webContents.on('console-message', (_e, _l, msg) => console.log('[page]', msg));
  await win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  console.log('page loaded');
  await new Promise((r) => setTimeout(r, 700));
  await shoot(win, 'tempmail-login-1280x800.png');
  win.setSize(390, 844);
  await shoot(win, 'tempmail-login-390x844.png');
  win.setSize(1280, 800);
  await win.webContents.executeJavaScript(seedScript);
  console.log('seeded');
  await win.loadFile(path.join(__dirname, '..', 'www', 'index.html'));
  await new Promise((r) => setTimeout(r, 1200));
  /* sesi contoh khusus screenshot: sembunyikan gerbang masuk */
  await win.webContents.executeJavaScript(
    "document.getElementById('auth-gate').classList.add('hidden');" +
    "document.getElementById('account-email').textContent='contoh@email.com';" +
    "document.getElementById('sync-status').textContent='Tersinkron 09:41 · 3 alamat, 2 folder, 3 email';" +
    "document.getElementById('sync-status').className='account-sync ok';");
  /* buka email berkode supaya kartu kode terlihat */
  await win.webContents.executeJavaScript(
    "document.getElementById('auth-gate').classList.add('hidden');" +
    "document.querySelectorAll('.mail-item')[0] && document.querySelectorAll('.mail-item')[0].click()");
  await new Promise((r) => setTimeout(r, 1600));
  win.webContents.invalidate();
  await shoot(win, 'tempmail-pc-1280x800.png');

  win.setSize(390, 844);
  await win.webContents.executeJavaScript(
    "document.body.classList.remove('reader-open'); document.querySelector('[data-view=inbox]').click()");
  await new Promise((r) => setTimeout(r, 700));
  await shoot(win, 'tempmail-hp-inbox-390x844.png');
  await win.webContents.executeJavaScript(
    "document.querySelector('[data-view=addresses]').click()");
  await shoot(win, 'tempmail-hp-alamat-390x844.png');
  await win.webContents.executeJavaScript(
    "document.querySelector('[data-view=inbox]').click(); document.querySelectorAll('.mail-item')[0].click()");
  await shoot(win, 'tempmail-hp-reader-390x844.png');
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
