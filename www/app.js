'use strict';
/* Temp Mail — inti aplikasi (PC Electron + HP Android WebView memakai file yang sama).
   Aturan utama: alamat & email tersimpan di IndexedDB perangkat dan TIDAK PERNAH
   dihapus sendiri oleh aplikasi. Penghapusan hanya manual oleh user. */
const APP_VERSION = '1.2.3';
const UPDATE_REPO = '369isme/TempMail';
const PROVIDERS = {
  mailtm: { name: 'Mail.tm', api: 'https://api.mail.tm' },
  mailgw: { name: 'Mail.gw', api: 'https://api.mail.gw' },
  neverla: { name: 'Neverla', api: 'https://neverla.web.id', domains: ['mixozia.com', 'linqmail.com', 'neverla.web.id'] },
  tempio: { name: 'Temp-Mail.io', api: 'https://api.internal.temp-mail.io' }
};
const FOLDER_COLORS = ['#14b8a6', '#7c3aed', '#db2777', '#2563eb', '#f59e0b', '#ef4444', '#22c55e', '#e2e8f0'];
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

/* ---------------- Bridge (Electron / Android / web) ---------------- */
const Bridge = window.TempMailBridge || null;
function bridgePlatform() {
  if (!Bridge) return 'web';
  try { return Bridge.platform || (Bridge.getPlatform && Bridge.getPlatform()) || 'web'; } catch (e) { return 'web'; }
}
const PLATFORM = bridgePlatform();
async function bridgeCopy(text) {
  if (Bridge && Bridge.copyText) { await Bridge.copyText(text); return true; }
  if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; }
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove(); return ok;
}
function bridgeOpen(url) {
  if (Bridge && Bridge.openExternal) { Bridge.openExternal(url); return; }
  window.open(url, '_blank', 'noopener');
}
function bridgeNotify(title, body) {
  try { if (Bridge && Bridge.notify) Bridge.notify(title, body); } catch (e) { /* abaikan */ }
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}
async function bridgeSaveFile(name, blob) {
  if (Bridge && Bridge.saveFile) {
    const b64 = await blobToBase64(blob);
    const res = await Bridge.saveFile(name, b64, blob.type || 'application/octet-stream');
    if (res && typeof res === 'object' && res.ok === false) throw new Error(res.error || 'Gagal menyimpan file.');
    return res;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return { ok: true };
}

/* ---------------- IndexedDB ---------------- */
let dbPromise = null;
function db() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open('tempmail-db', 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('inboxes', { keyPath: 'id' });
      d.createObjectStore('folders', { keyPath: 'id' });
      const m = d.createObjectStore('messages', { keyPath: 'key' });
      m.createIndex('inboxId', 'inboxId', { unique: false });
      d.createObjectStore('attachments', { keyPath: 'key' });
      d.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    const req = fn(tx.objectStore(store));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    if (req) req.onerror = () => reject(req.error);
  });
}
const dbAll = (store) => idb(store, 'readonly', (s) => s.getAll());
const dbPut = (store, val) => idb(store, 'readwrite', (s) => s.put(val));
const dbDel = (store, key) => idb(store, 'readwrite', (s) => s.delete(key));
async function dbByInbox(inboxId) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = d.transaction('messages', 'readonly').objectStore('messages').index('inboxId').getAll(inboxId);
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

/* ---------------- State ---------------- */
const state = {
  inboxes: [], folders: [], messages: [],
  activeInboxId: localStorage.getItem('tm-active-inbox') || null,
  activeMessageKey: null, collapsed: JSON.parse(localStorage.getItem('tm-collapsed') || '{}'),
  domains: {}, syncing: false, checkingAll: false,
  update: { phase: 'idle', version: null, percent: 0, asset: null }
};
const activeInbox = () => state.inboxes.find((i) => i.id === state.activeInboxId) || null;

/* ---------------- Toast & modal ---------------- */
function toast(msg, kind) {
  const t = document.createElement('div');
  t.className = 'toast' + (kind ? ' ' + kind : '');
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
function openModal(id) { $(id).classList.remove('hidden'); }
function closeModal(id) { $(id).classList.add('hidden'); }
document.querySelectorAll('.modal').forEach((m) => {
  m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
});
let confirmResolve = null;
function askConfirm(title, text, okLabel, extraHtml) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  $('confirm-ok').textContent = okLabel || 'Ya, hapus';
  $('confirm-extra').innerHTML = extraHtml || '';
  openModal('modal-confirm');
  return new Promise((resolve) => { confirmResolve = resolve; });
}
$('confirm-cancel').onclick = () => { closeModal('modal-confirm'); if (confirmResolve) confirmResolve(false); };
$('confirm-ok').onclick = () => { closeModal('modal-confirm'); if (confirmResolve) confirmResolve(true); };

/* ---------------- API penyedia ---------------- */
class ApiError extends Error { constructor(msg, status) { super(msg); this.status = status; } }
/* Panggilan API lewat bridge native bila ada (Mail.tm tidak mendukung CORS,
   jadi fetch dari renderer akan diblokir). Fallback fetch untuk web. */
const apiCallbacks = {};
window.__tmApiCallback = (id, json) => {
  const cb = apiCallbacks[id];
  if (!cb) return;
  delete apiCallbacks[id];
  try { cb.resolve(JSON.parse(json)); } catch (e) { cb.reject(e); }
};
async function nativeRequest(url, method, headers, body) {
  if (Bridge && Bridge.apiRequest) {
    return Bridge.apiRequest(method, url, JSON.stringify(headers || {}), body || '');
  }
  if (Bridge && Bridge.apiRequestAsync) {
    const id = uid();
    return new Promise((resolve, reject) => {
      apiCallbacks[id] = { resolve, reject };
      Bridge.apiRequestAsync(id, method, url, JSON.stringify(headers || {}), body || '');
      setTimeout(() => {
        if (apiCallbacks[id]) { delete apiCallbacks[id]; reject(new Error('Permintaan ke server terlalu lama.')); }
      }, 35000);
    });
  }
  /* Web biasa (tanpa bridge): coba langsung dulu. Mail.tm/Mail.gw tidak
     mengirim header CORS, jadi bila fetch langsung diblokir, coba proxy
     CORS publik berurutan. Supabase & GitHub mendukung CORS langsung. */
  const attempts = [];
  if (/api\.mail\.(tm|gw)/.test(url)) {
    /* Proxy milik sendiri di Supabase (Edge Function mail-proxy): Mail.tm/
       Mail.gw tidak mengirim header CORS. Proxy publik hanya cadangan. */
    attempts.push('https://cwavsrbayepsydttfgpy.supabase.co/functions/v1/mail-proxy?url=' + encodeURIComponent(url));
    attempts.push(url);
    attempts.push('https://api.codetabs.com/v1/proxy?quest=' + encodeURIComponent(url));
    if (method === 'GET') attempts.push('https://api.allorigins.win/raw?url=' + encodeURIComponent(url));
  } else {
    attempts.push(url);
  }
  let lastFetchError = null;
  for (const attemptUrl of attempts) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25000);
  try {
    const res = await fetch(attemptUrl, { method, headers, body: body || undefined, signal: ctrl.signal });
    const buf = await res.arrayBuffer();
    let binary = '';
    const bytes = new Uint8Array(buf);
    for (let i = 0; i < bytes.length; i += 32768) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 32768));
    }
    return { status: res.status, base64: btoa(binary), contentType: res.headers.get('content-type') || '' };
  } catch (e) { lastFetchError = e; }
  finally { clearTimeout(timer); }
  }
  throw lastFetchError || new Error('Permintaan jaringan gagal.');
}
function base64ToBytes(b64) {
  const bin = atob(b64 || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function apiFetch(provider, path, opts) {
  opts = opts || {};
  const headers = Object.assign({ Accept: 'application/ld+json' }, opts.headers || {});
  let res;
  try {
    res = await nativeRequest(PROVIDERS[provider].api + path, opts.method || 'GET', headers, opts.body || '');
  } catch (e) {
    throw new ApiError('Tidak bisa menghubungi server ' + PROVIDERS[provider].name + '. Periksa koneksi internetmu.', 0);
  }
  if (!res.status) {
    throw new ApiError('Tidak bisa menghubungi server ' + PROVIDERS[provider].name + '. Periksa koneksi internetmu.', 0);
  }
  if (res.status === 429) {
    throw new ApiError('Server ' + PROVIDERS[provider].name + ' membatasi permintaan (terlalu sering). Tunggu sekitar 1 menit, lalu coba lagi.', 429);
  }
  if (opts.raw) {
    if (res.status < 200 || res.status >= 300) throw new ApiError('Server menjawab ' + res.status + '.', res.status);
    return {
      status: res.status,
      blob: async () => new Blob([base64ToBytes(res.base64)], { type: res.contentType || 'application/octet-stream' })
    };
  }
  const text = res.text != null ? res.text : new TextDecoder().decode(base64ToBytes(res.base64));
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* bukan JSON */ }
  if (res.status < 200 || res.status >= 300) {
    let msg = 'Server menjawab ' + res.status + '.';
    if (data && data['hydra:description']) msg = data['hydra:description'];
    else if (data && data.detail) msg = data.detail;
    else if (data && data.message) msg = data.message;
    if (res.status === 422) msg = 'Alamat itu sudah dipakai orang lain atau tidak valid. Ganti nama alamatnya, lalu coba lagi.';
    if (res.status === 401) msg = 'Login ke server ' + PROVIDERS[provider].name + ' ditolak (401). Alamat & arsipmu tetap tersimpan di aplikasi; coba lagi nanti atau buat alamat di penyedia lain.';
    throw new ApiError(msg, res.status);
  }
  return data;
}
const hydraList = (data) => (data && (data['hydra:member'] || data.member)) || [];
async function fetchDomains(provider) {
  if (PROVIDERS[provider].domains) return PROVIDERS[provider].domains;
  if (provider === 'tempio') {
    const d = await apiFetch('tempio', '/api/v3/domains');
    return (d.domains || []).map((x) => x.name).slice(0, 30);
  }
  if (state.domains[provider]) return state.domains[provider];
  const data = await apiFetch(provider, '/domains');
  const list = hydraList(data).filter((d) => d.isActive !== false).map((d) => d.domain);
  state.domains[provider] = list;
  return list;
}
function noDotAddress(address) {
  const at = String(address || '').indexOf('@');
  if (at <= 0) return address;
  return address.slice(0, at).replace(/\./g, '') + address.slice(at);
}
async function getToken(inbox) {
  let data = null, lastErr = null;
  /* Mail.tm membuang titik di nama alamat saat akun dibuat
     (kenanga.kopi141@ -> kenangakopi141@). Alamat lama yang tersimpan
     bertitik dicoba juga tanpa titik, lalu alamatnya diperbaiki. */
  const candidates = [inbox.address];
  const noDots = noDotAddress(inbox.address);
  if (noDots !== inbox.address) candidates.push(noDots);
  for (const address of candidates) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        data = await apiFetch(inbox.provider, '/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address, password: inbox.password })
        });
        if (address !== inbox.address) {
          inbox.address = address;
          /* Alamat terkoreksi harus naik ke akun sinkron, kalau tidak
             sinkron berikutnya mengembalikan versi bertitik dari server. */
          queueAccountSync();
        }
        break;
      } catch (e) {
        lastErr = e;
        if (e.status !== 401) throw e;
        if (attempt < 1) await new Promise((r) => setTimeout(r, 2000));
      }
    }
    if (data) break;
  }
  if (!data && lastErr && lastErr.status === 401) {
    /* Self-heal: akun bisa hilang di server penyedia (dibersihkan
       penyedia) sementara alamat+password tersimpan di aplikasi.
       Daftarkan ulang alamat yang sama dengan password yang sama,
       lalu login lagi. Kalau akun ternyata masih ada dengan password
       lain, server menolak (422) dan error asli diteruskan. */
    try {
      await apiFetch(inbox.provider, '/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: noDots, password: inbox.password })
      });
      data = await apiFetch(inbox.provider, '/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: noDots, password: inbox.password })
      });
      if (noDots !== inbox.address) { inbox.address = noDots; queueAccountSync(); }
    } catch (e) {
      if (e.status === 422) {
        throw new ApiError('Alamat ini tidak bisa dipulihkan di server ' + PROVIDERS[inbox.provider].name +
          ' (akunnya ada tapi password tersimpan tidak cocok). Buat alamat baru untuk menerima OTP; alamat lama tetap tersimpan di aplikasi.', 401);
      }
      if (e.status === 429) {
        throw new ApiError('Server ' + PROVIDERS[inbox.provider].name + ' membatasi permintaan. Tunggu sekitar 1 menit, lalu tekan Cek Semua lagi.', 429);
      }
    }
  }
  if (!data) throw lastErr;
  inbox.token = data.token; inbox.tokenAt = Date.now();
  /* Bukti password ini benar-benar bisa login. Status 'ok' saja tidak
     cukup: status itu bisa datang dari token lama walau password
     tersimpan sudah salah, dan sinkron tidak boleh menimpa password
     server hanya bermodal status. */
  inbox.pwVerifiedAt = Date.now();
  if (data.id) inbox.accountId = data.id;
  await dbPut('inboxes', inbox);
  return inbox.token;
}
async function authFetch(inbox, path, opts) {
  opts = opts || {};
  if (!inbox.token) await getToken(inbox);
  const run = () => apiFetch(inbox.provider, path, Object.assign({}, opts, {
    headers: Object.assign({}, opts.headers || {}, { Authorization: 'Bearer ' + inbox.token })
  }));
  try { return await run(); }
  catch (e) {
    if (e.status === 401) { await getToken(inbox); return run(); }
    throw e;
  }
}
function setNet(ok) {
  const el = $('net-status');
  el.className = 'net-status ' + (ok === null ? '' : ok ? 'ok' : 'err');
  el.title = ok === null ? 'Status koneksi belum dicek' : ok ? 'Terhubung ke server email' : 'Tidak terhubung ke server email';
}

/* ---------------- Ekstraksi kode verifikasi / OTP ---------------- */
function htmlToText(html) {
  if (!html) return '';
  const d = document.createElement('div');
  d.innerHTML = String(html).replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n');
  return (d.textContent || '').replace(/[ \t]+/g, ' ');
}
function extractCodes(subject, bodyText) {
  const fields = [
    { text: String(subject || ''), bonus: 45 },
    { text: String(bodyText || ''), bonus: 0 }
  ];
  const found = new Map();
  const add = (code, score) => {
    code = String(code).trim();
    if (!/^[A-Za-z0-9]{4,8}$/.test(code)) return;
    if (/^\d+$/.test(code) && code.length < 4) return;
    if (/^[A-Za-z]+$/.test(code)) return; /* harus ada angka */
    const prev = found.get(code);
    if (!prev || score > prev) found.set(code, score);
  };
  const KEY = '(?:kode(?:\\s+verifikasi)?|otp|verifikasi|verification(?:\\s+code)?|passcode|one[-\\s]?time(?:\\s+(?:code|password))?|security\\s+code|auth(?:entication)?\\s+code|pin|code)';
  for (const f of fields) {
    const t = f.text;
    let m;
    /* kata kunci ... KODE */
    const re1 = new RegExp(KEY + '[^A-Za-z0-9]{0,40}?([A-Za-z0-9]{4,8})(?![A-Za-z0-9])', 'gi');
    while ((m = re1.exec(t))) {
      const before = t.slice(Math.max(0, m.index - 12), m.index).toLowerCase();
      if (/(rp|idr|usd|\$|harga|total|telepon|phone|telp|wa|whatsapp)\s*$/.test(before)) continue;
      add(m[1], 100 + f.bonus + (m[1].length === 6 ? 10 : 0));
    }
    /* KODE ... kata kunci */
    const re2 = new RegExp('(?<![A-Za-z0-9])([A-Za-z0-9]{4,8})(?![A-Za-z0-9])[^A-Za-z0-9]{0,25}?' + KEY, 'gi');
    while ((m = re2.exec(t))) add(m[1], 90 + f.bonus);
    /* baris berdiri sendiri berisi angka saja */
    const re3 = /(?:^|\n)\s*(\d{4,8})\s*(?:\n|$)/g;
    while ((m = re3.exec(t))) {
      const n = m[1];
      if (n.length === 4 && +n >= 1900 && +n <= 2099) continue; /* tahun */
      add(n, 60 + f.bonus + (n.length === 6 ? 10 : 0));
    }
    /* subject: angka 4-8 digit berdiri sendiri yang jelas */
    if (f.bonus > 0) {
      const re4 = /(?<![\d\-/:.])(\d{4,8})(?![\d\-/:.])/g;
      while ((m = re4.exec(t))) {
        const n = m[1];
        if (n.length === 4 && +n >= 1900 && +n <= 2099) continue;
        if (/^0\d{7,}$/.test(n)) continue; /* mirip nomor telepon */
        add(n, 55 + (n.length === 6 ? 10 : 0));
      }
    }
  }
  return [...found.entries()].sort((a, b) => b[1] - a[1]).map(([code]) => code).slice(0, 4);
}
function messageCodes(msg) {
  if (msg.codes && msg.codes.length) return msg.codes;
  const body = msg.text || htmlToText((msg.html || []).join('\n')) || msg.intro || '';
  return extractCodes(msg.subject, body + '\n' + (msg.intro || ''));
}

/* ---------------- Sinkronisasi & arsip ---------------- */
function normalizeListItem(inbox, item) {
  return {
    id: uid(), key: inbox.id + '|' + item.id, inboxId: inbox.id, serverId: item.id,
    fromName: (item.from && item.from.name) || '', fromAddr: (item.from && item.from.address) || '',
    subject: item.subject || '(tanpa judul)', intro: item.intro || '',
    date: item.createdAt || new Date().toISOString(), seen: !!item.seen,
    hasAttachments: !!item.hasAttachments, archived: false, codes: []
  };
}
async function archiveDetail(inbox, base) {
  let detail;
  if (inbox.provider === 'tempio') {
    const list = await apiFetch('tempio', '/api/v3/email/' + encodeURIComponent(inbox.address) + '/messages',
      { headers: { Authorization: 'Bearer ' + inbox.password } });
    const d = (Array.isArray(list) ? list : []).find((m) => m.id === base.serverId) || {};
    detail = { from: { name: '', address: d.from || '' }, subject: d.subject,
      text: d.body_text || '', html: d.body_html ? [d.body_html] : [], attachments: [] };
  } else if (inbox.provider === 'neverla') {
    const d = await apiFetch('neverla', '/api/v1/message/' + encodeURIComponent(base.serverId) +
      '?address=' + encodeURIComponent(inbox.address));
    detail = { from: { name: d.from_name || '', address: d.from || '' }, subject: d.subject,
      text: d.text || '', html: d.html ? [d.html] : [], attachments: d.attachments || [] };
  } else {
    detail = await authFetch(inbox, '/messages/' + encodeURIComponent(base.serverId));
  }
  const html = Array.isArray(detail.html) ? detail.html : (detail.html ? [detail.html] : []);
  const rec = Object.assign({}, base, {
    fromName: (detail.from && detail.from.name) || base.fromName,
    fromAddr: (detail.from && detail.from.address) || base.fromAddr,
    subject: detail.subject || base.subject,
    text: detail.text || '', html,
    attachments: (detail.attachments || []).map((a) => ({
      id: a.id, filename: a.filename || 'lampiran', contentType: a.contentType || '',
      size: a.size || 0, disposition: a.disposition || ''
    })),
    archived: true, archivedAt: new Date().toISOString()
  });
  rec.codes = extractCodes(rec.subject, (rec.text || htmlToText(html.join('\n'))) + '\n' + (rec.intro || ''));
  await dbPut('messages', rec);
  return rec;
}
/* Objek alamat di memori bisa basi bila sinkron akun baru saja
   memperbaiki passwordnya di penyimpanan. Sebelum menulis balik,
   ambil password terbaru supaya perbaikan itu tidak tertimpa. */
async function refreshStoredPassword(inbox) {
  const fresh = (await dbAll('inboxes')).find((i) => i.id === inbox.id);
  if (fresh && fresh.password && fresh.password !== inbox.password) {
    inbox.password = fresh.password;
    inbox.pwVerifiedAt = fresh.pwVerifiedAt || inbox.pwVerifiedAt;
  }
}
/* Ambil daftar dari server, arsipkan yang baru secara lengkap.
   Email lama yang sudah tidak ada di server TIDAK dihapus dari arsip lokal. */
async function syncInbox(inbox, opts) {
  opts = opts || {};
  const known = new Map((await dbByInbox(inbox.id)).map((m) => [m.key, m]));
  let items;
  if (inbox.provider === 'tempio') {
    let data = [];
    try {
      data = await apiFetch('tempio', '/api/v3/email/' + encodeURIComponent(inbox.address) + '/messages',
        { headers: { Authorization: 'Bearer ' + inbox.password } });
    } catch (e) {
      if (e.status !== 404) throw e; /* kotak kosong dijawab 404, itu normal */
    }
    items = (Array.isArray(data) ? data : []).map((m) => ({
      id: m.id, from: { name: '', address: m.from || '' },
      subject: m.subject, intro: (m.body_text || '').slice(0, 120),
      createdAt: m.created_at || m.date || new Date().toISOString(),
      seen: false, hasAttachments: false
    }));
  } else if (inbox.provider === 'neverla') {
    const data = await apiFetch('neverla', '/api/v1/mailbox?address=' + encodeURIComponent(inbox.address));
    items = (data.messages || []).map((m) => ({
      id: m.id, from: { name: m.from_name || '', address: m.from || '' },
      subject: m.subject, intro: m.preview || '', createdAt: m.date,
      seen: !!m.seen, hasAttachments: !!m.attachments
    }));
  } else {
    const data = await authFetch(inbox, '/messages');
    items = hydraList(data);
  }
  const fresh = [];
  for (const item of items) {
    const base = normalizeListItem(inbox, item);
    const old = known.get(base.key);
    if (!old) {
      try { fresh.push(await archiveDetail(inbox, base)); }
      catch (e) { await dbPut('messages', base); fresh.push(base); }
    } else if (!old.archived) {
      try { await archiveDetail(inbox, Object.assign({}, old, { seen: old.seen })); } catch (e) { /* tetap tersimpan */ }
    } else if (old.seen !== base.seen && !old.seen) {
      /* status dibaca dari perangkat lain */
      old.seen = base.seen; await dbPut('messages', old);
    }
  }
  inbox.lastCheckedAt = new Date().toISOString();
  inbox.status = 'ok'; inbox.statusMsg = '';
  await refreshStoredPassword(inbox);
  await dbPut('inboxes', inbox);
  setNet(true);
  queueAccountSync();
  if (fresh.length && !opts.silent) {
    for (const msg of fresh.slice(0, 3)) {
      const codes = messageCodes(msg);
      const title = codes.length ? 'Kode verifikasi: ' + codes[0] : 'Email baru masuk';
      const body = (msg.fromName || msg.fromAddr || 'Pengirim') + ' — ' + msg.subject + ' → ' + inbox.address;
      bridgeNotify(title, body);
      toast(codes.length ? 'Kode ' + codes[0] + ' masuk ke ' + inbox.address : 'Email baru masuk ke ' + inbox.address, 'ok');
    }
  }
  return fresh;
}
async function loadAll() {
  state.inboxes = (await dbAll('inboxes')).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  state.folders = (await dbAll('folders')).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  if (!state.inboxes.find((i) => i.id === state.activeInboxId)) {
    state.activeInboxId = state.inboxes.length ? state.inboxes[0].id : null;
  }
  state.messages = state.activeInboxId ? await dbByInbox(state.activeInboxId) : [];
  state.messages.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}
async function unreadCounts() {
  const all = await dbAll('messages');
  const map = {};
  for (const m of all) if (!m.seen) map[m.inboxId] = (map[m.inboxId] || 0) + 1;
  return map;
}

/* ---------------- Render ---------------- */
function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso); if (isNaN(d)) return '';
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const time = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  if (sameDay) return 'Hari ini ' + time;
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Kemarin ' + time;
  return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' }) + ' ' + time;
}
function fmtSize(n) {
  if (!n) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
let unreadMap = {};
async function renderSidebar() {
  unreadMap = await unreadCounts();
  $('inbox-count').textContent = state.inboxes.length;
  const q = ($('address-search').value || '').toLowerCase().trim();
  const match = (i) => !q || i.address.toLowerCase().includes(q) || (i.note || '').toLowerCase().includes(q);
  const groups = state.folders.map((f) => ({ folder: f, items: state.inboxes.filter((i) => i.folderId === f.id && match(i)) }));
  const noFolder = state.inboxes.filter((i) => !i.folderId && match(i));
  groups.push({ folder: null, items: noFolder });
  const wrap = $('folder-list');
  wrap.innerHTML = '';
  if (!state.inboxes.length) {
    wrap.innerHTML = '<div class="empty-box"><div class="big">✉</div>Belum ada alamat.<br>Tekan <b>Buat Alamat Baru</b> untuk mulai.</div>';
    return;
  }
  for (const g of groups) {
    if (q && !g.items.length) continue;
    const fid = g.folder ? g.folder.id : '__none';
    const collapsed = !!state.collapsed[fid] && !q;
    const sec = document.createElement('div');
    sec.className = 'folder' + (collapsed ? ' collapsed' : '');
    const color = g.folder ? g.folder.color : '#475569';
    const name = g.folder ? g.folder.name : 'Tanpa Folder';
    sec.innerHTML =
      '<button class="folder-head" data-folder-toggle="' + fid + '">' +
      '<span class="folder-dot" style="background:' + esc(color) + '"></span>' +
      '<span class="folder-name">' + esc(name) + '</span>' +
      '<span class="folder-count">' + g.items.length + ' alamat</span>' +
      '<span class="folder-chev">▾</span></button>' +
      (g.folder ? '<div class="folder-tools">' +
        '<button class="tool-btn" data-folder-rename="' + g.folder.id + '">✎ Ganti nama</button>' +
        '<button class="tool-btn" data-folder-delete="' + g.folder.id + '">Hapus folder</button></div>' : '') +
      '<div class="folder-body"></div>';
    const body = sec.querySelector('.folder-body');
    if (!g.items.length) {
      body.innerHTML = '<div class="folder-empty">Folder kosong. Pindahkan alamat ke sini lewat menu ⋮ pada alamat.</div>';
    }
    for (const inbox of g.items) {
      const unread = unreadMap[inbox.id] || 0;
      const el = document.createElement('div');
      el.className = 'inbox-item' + (inbox.id === state.activeInboxId ? ' active' : '');
      el.setAttribute('role', 'button');
      el.innerHTML =
        '<div class="inbox-top"><div class="inbox-addr">' + esc(inbox.address) + '</div>' +
        (unread ? '<span class="unread-badge">' + unread + '</span>' : '') +
        '<button class="inbox-menu-btn" data-inbox-menu="' + inbox.id + '" title="Menu alamat">⋮</button></div>' +
        (inbox.note ? '<div class="inbox-note">📌 ' + esc(inbox.note) + '</div>' : '') +
        '<div class="inbox-meta"><span>' + esc(PROVIDERS[inbox.provider].name) + '</span>' +
        '<span>' + (inbox.status === 'ok' ? '● Aktif — terakhir dicek ' + esc(fmtDate(inbox.lastCheckedAt))
          : inbox.status === 'error' ? '● Gagal cek: ' + esc(inbox.statusMsg || 'tidak diketahui')
          : '○ Belum terbukti aktif — belum dicek') + '</span></div>';
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-inbox-menu]')) return;
        selectInbox(inbox.id);
      });
      body.appendChild(el);
    }
    wrap.appendChild(sec);
  }
  wrap.querySelectorAll('[data-folder-toggle]').forEach((b) => b.onclick = () => {
    const fid = b.getAttribute('data-folder-toggle');
    state.collapsed[fid] = !state.collapsed[fid];
    localStorage.setItem('tm-collapsed', JSON.stringify(state.collapsed));
    renderSidebar();
  });
  wrap.querySelectorAll('[data-folder-rename]').forEach((b) => b.onclick = () => openFolderModal(b.getAttribute('data-folder-rename')));
  wrap.querySelectorAll('[data-folder-delete]').forEach((b) => b.onclick = () => deleteFolder(b.getAttribute('data-folder-delete')));
  wrap.querySelectorAll('[data-inbox-menu]').forEach((b) => b.onclick = (e) => {
    e.stopPropagation(); openAddressMenu(b.getAttribute('data-inbox-menu'));
  });
}
function renderAddressCard() {
  const inbox = activeInbox();
  $('active-address').textContent = inbox ? inbox.address : 'Belum ada alamat — buat dulu ya';
  $('btn-copy-address').disabled = !inbox;
  $('btn-refresh').disabled = !inbox;
  const bt = $('btn-test-email'); if (bt) bt.disabled = !inbox;
  $('active-provider').textContent = inbox ? PROVIDERS[inbox.provider].name : '';
  const st = $('active-status');
  if (!inbox) { st.textContent = ''; st.className = 'meta-chip'; }
  else if (inbox.status === 'ok') { st.textContent = '● Aktif — bisa menerima email lagi'; st.className = 'meta-chip ok'; }
  else if (inbox.status === 'error') { st.textContent = '● Gagal cek: ' + (inbox.statusMsg || 'tidak diketahui') + ' — arsip tetap aman'; st.className = 'meta-chip err'; }
  else { st.textContent = '○ Belum dicek'; st.className = 'meta-chip'; }
  $('last-checked').textContent = inbox && inbox.lastCheckedAt ? 'Terakhir dicek ' + fmtDate(inbox.lastCheckedAt) : '';
}
function renderMailList() {
  const q = ($('search-input').value || '').toLowerCase().trim();
  const list = state.messages.filter((m) => !q ||
    (m.fromName + ' ' + m.fromAddr + ' ' + m.subject + ' ' + (m.text || '') + ' ' + (m.intro || '')).toLowerCase().includes(q));
  $('mail-count').textContent = state.messages.length + ' email tersimpan';
  const wrap = $('mail-list');
  wrap.innerHTML = '';
  if (!activeInbox()) {
    wrap.innerHTML = '<div class="empty-box"><div class="big">📬</div><b>Selamat datang di Temp Mail</b><br>Buat alamat email pertamamu, lalu pakai untuk daftar akun atau terima kode verifikasi.<br><br><button class="btn btn-primary" id="empty-create">＋ Buat Alamat Baru</button></div>';
    const b = $('empty-create'); if (b) b.onclick = () => openNewInbox();
    return;
  }
  if (!list.length) {
    wrap.innerHTML = '<div class="empty-box"><div class="big">✉</div>' +
      (q ? 'Tidak ada email yang cocok dengan pencarianmu.' :
        '<b>Kotak masuk masih kosong</b><br>Email yang masuk akan tampil di sini dan langsung tersimpan di aplikasi.') + '</div>';
    return;
  }
  for (const m of list) {
    const codes = messageCodes(m);
    const el = document.createElement('div');
    el.setAttribute('role', 'button');
    el.className = 'mail-item' + (m.seen ? '' : ' unread') + (m.key === state.activeMessageKey ? ' active' : '');
    el.innerHTML =
      '<div class="mail-top">' + (m.seen ? '' : '<span class="unread-dot"></span>') +
      '<span class="mail-from">' + esc(m.fromName || m.fromAddr || 'Pengirim') + '</span>' +
      '<span class="mail-date">' + esc(fmtDate(m.date)) + '</span>' +
      '<button class="mail-delete-btn" data-delete-mail="' + esc(m.key) + '" title="Hapus pesan ini">🗑</button></div>' +
      '<div class="mail-subject">' + esc(m.subject) + '</div>' +
      (m.intro ? '<div class="mail-intro">' + esc(m.intro) + '</div>' : '') +
      '<div class="mail-tags">' +
      (codes.length ? '<span class="tag code">Kode: ' + esc(codes[0]) + '</span>' : '') +
      (m.hasAttachments || (m.attachments && m.attachments.length) ? '<span class="tag">📎 Lampiran</span>' : '') +
      (m.archived ? '<span class="tag">✓ Tersimpan</span>' : '') +
      '</div>';
    el.onclick = (e) => {
      if (e.target.closest('[data-delete-mail]')) return;
      openMessage(m.key);
    };
    const delBtn = el.querySelector('[data-delete-mail]');
    if (delBtn) delBtn.onclick = (e) => { e.stopPropagation(); deleteMessage(m); };
    wrap.appendChild(el);
  }
}
async function renderAll() {
  await renderSidebar();
  renderAddressCard();
  renderMailList();
}

/* ---------------- Baca email ---------------- */
let readerImagesOn = false;
function sanitizeHtml(html, loadImages) {
  let s = String(html || '');
  s = s.replace(/<script[\s\S]*?<\/script>/gi, '')
       .replace(/<(iframe|object|embed|form|base|meta|link)[^>]*>/gi, '')
       .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
       .replace(/(href|src)\s*=\s*(["'])\s*javascript:[^"']*\2/gi, '$1="#"');
  if (!loadImages) {
    s = s.replace(/<img([^>]*?)\ssrc\s*=\s*(["'])(.*?)\2/gi, '<img$1 data-blocked-src=$2$3$2 alt="[gambar diblokir]"');
    s = s.replace(/url\(\s*(["']?)(https?:[^)"']+)\1\s*\)/gi, 'none');
  }
  return '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<style>body{font-family:Segoe UI,system-ui,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111;margin:14px;word-break:break-word}' +
    'img{max-width:100%;height:auto}a{color:#0d9488}table{max-width:100%}</style></head><body>' + s + '</body></html>';
}
function extractLinks(msg) {
  const found = new Set();
  const html = (msg.html || []).join('\n');
  let m; const re = /href\s*=\s*["'](https?:\/\/[^"']+)["']/gi;
  while ((m = re.exec(html))) found.add(m[1].replace(/&amp;/g, '&'));
  const re2 = /https?:\/\/[^\s<>"')]+/g;
  const text = msg.text || '';
  while ((m = re2.exec(text))) found.add(m[0]);
  return [...found].slice(0, 12);
}
async function openMessage(key) {
  const msg = state.messages.find((m) => m.key === key);
  if (!msg) return;
  state.activeMessageKey = key;
  readerImagesOn = false;
  const inbox = activeInbox();
  if (!msg.archived && inbox) {
    try {
      const full = await archiveDetail(inbox, msg);
      Object.assign(msg, full);
    } catch (e) { toast('Isi lengkap belum bisa diambil dari server: ' + e.message, 'err'); }
  }
  if (!msg.seen) {
    msg.seen = true;
    await dbPut('messages', msg);
    queueAccountSync();
    if (inbox) {
      authFetch(inbox, '/messages/' + encodeURIComponent(msg.serverId), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/merge-patch+json' },
        body: JSON.stringify({ seen: true })
      }).catch(() => { /* arsip lokal tetap benar */ });
    }
  }
  renderMailList(); renderSidebar();
  $('reader-empty').classList.add('hidden');
  $('reader-content').classList.remove('hidden');
  document.body.classList.add('reader-open');
  $('reader-subject').textContent = msg.subject;
  $('reader-from-name').textContent = msg.fromName || msg.fromAddr || 'Pengirim';
  $('reader-from-addr').textContent = msg.fromAddr || '';
  $('reader-avatar').textContent = (msg.fromName || msg.fromAddr || '?').trim().charAt(0).toUpperCase();
  $('reader-date').textContent = fmtDate(msg.date);
  $('reader-saved').textContent = msg.archived
    ? '✓ Email ini tersimpan di aplikasi — tetap bisa dibaca walau offline atau server menghapusnya.'
    : 'Email ini belum terarsip lengkap. Tekan Perbarui saat online untuk menyimpannya.';
  /* Kartu kode */
  const codes = messageCodes(msg);
  const codeBox = $('code-box');
  if (codes.length) {
    codeBox.classList.remove('hidden');
    codeBox.innerHTML = '<div class="code-card"><div><div class="code-label">Kode Verifikasi</div>' +
      '<div class="code-value">' + esc(codes[0]) + '</div></div>' +
      '<button class="btn btn-teal" id="btn-copy-code">Salin Kode</button>' +
      (codes.length > 1 ? '<div class="code-others">Kode lain yang mungkin: ' +
        codes.slice(1).map((c) => '<button class="tool-btn" data-copy-code="' + esc(c) + '">' + esc(c) + ' ⧉</button>').join(' ') + '</div>' : '') +
      '</div>';
    $('btn-copy-code').onclick = async () => {
      await bridgeCopy(codes[0]); toast('Kode ' + codes[0] + ' tersalin.', 'ok');
    };
    codeBox.querySelectorAll('[data-copy-code]').forEach((b) => b.onclick = async () => {
      await bridgeCopy(b.getAttribute('data-copy-code')); toast('Kode tersalin.', 'ok');
    });
  } else { codeBox.classList.add('hidden'); codeBox.innerHTML = ''; }
  renderReaderBody(msg);
  /* Lampiran */
  const attWrap = $('attachments');
  const atts = msg.attachments || [];
  if (atts.length) {
    attWrap.classList.remove('hidden');
    attWrap.innerHTML = atts.map((a, i) =>
      '<div class="att-item"><span>📎</span><span class="att-name">' + esc(a.filename) +
      (a.size ? ' <span class="muted small">(' + fmtSize(a.size) + ')</span>' : '') + '</span>' +
      '<button class="btn btn-ghost small-btn" data-att="' + i + '">Unduh</button></div>').join('');
    attWrap.querySelectorAll('[data-att]').forEach((b) => b.onclick = () => downloadAttachment(msg, atts[+b.getAttribute('data-att')]));
  } else { attWrap.classList.add('hidden'); attWrap.innerHTML = ''; }
  /* Link */
  const links = extractLinks(msg);
  const linkWrap = $('reader-links');
  if (links.length) {
    linkWrap.classList.remove('hidden');
    linkWrap.innerHTML = '<h4>Link di email ini</h4>' + links.map((u, i) =>
      '<div class="link-item"><span class="link-url" title="' + esc(u) + '">' + esc(u) + '</span>' +
      '<button class="btn btn-ghost small-btn" data-link="' + i + '">Buka</button>' +
      '<button class="btn btn-ghost small-btn" data-link-copy="' + i + '">Salin</button></div>').join('');
    linkWrap.querySelectorAll('[data-link]').forEach((b) => b.onclick = () => bridgeOpen(links[+b.getAttribute('data-link')]));
    linkWrap.querySelectorAll('[data-link-copy]').forEach((b) => b.onclick = async () => {
      await bridgeCopy(links[+b.getAttribute('data-link-copy')]); toast('Link tersalin.', 'ok');
    });
  } else { linkWrap.classList.add('hidden'); linkWrap.innerHTML = ''; }
  $('reader').scrollTop = 0;
}
function renderReaderBody(msg) {
  const body = $('reader-body');
  const html = (msg.html || []).join('\n');
  const hasRemoteImg = /<img[^>]+src\s*=\s*["']https?:/i.test(html);
  const imgBtn = $('btn-toggle-images');
  if (html && hasRemoteImg) {
    imgBtn.classList.remove('hidden');
    imgBtn.textContent = readerImagesOn ? 'Sembunyikan gambar' : 'Muat gambar';
    imgBtn.onclick = () => { readerImagesOn = !readerImagesOn; renderReaderBody(msg); };
  } else imgBtn.classList.add('hidden');
  if (html) {
    body.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');
    frame.title = 'Isi email';
    frame.srcdoc = sanitizeHtml(html, readerImagesOn);
    frame.onload = () => {
      try {
        const h = frame.contentDocument.documentElement.scrollHeight;
        frame.style.height = Math.min(Math.max(h + 24, 220), 4000) + 'px';
      } catch (e) { frame.style.height = '480px'; }
    };
    body.appendChild(frame);
  } else {
    body.innerHTML = '<div class="reader-text">' + esc(msg.text || msg.intro || '(email kosong)') + '</div>';
  }
}
async function downloadAttachment(msg, att) {
  const inbox = activeInbox();
  const cacheKey = msg.key + '|' + att.id;
  try {
    const cached = await idb('attachments', 'readonly', (s) => s.get(cacheKey));
    let blob;
    if (cached && cached.data) {
      blob = new Blob([cached.data], { type: cached.contentType || att.contentType || 'application/octet-stream' });
    } else {
      if (!inbox) throw new Error('Alamat aktif tidak ditemukan.');
      const res = await authFetch(inbox, '/messages/' + encodeURIComponent(msg.serverId) +
        '/attachment/' + encodeURIComponent(att.id), { raw: true });
      blob = await res.blob();
      const buf = await blob.arrayBuffer();
      await dbPut('attachments', { key: cacheKey, filename: att.filename, contentType: blob.type, data: buf });
    }
    await bridgeSaveFile(att.filename, blob);
    toast('Lampiran "' + att.filename + '" tersimpan.', 'ok');
  } catch (e) { toast('Gagal mengunduh lampiran: ' + e.message, 'err'); }
}

/* ---------------- Aksi alamat ---------------- */
async function selectInbox(id) {
  state.activeInboxId = id;
  localStorage.setItem('tm-active-inbox', id);
  state.activeMessageKey = null;
  document.body.classList.remove('reader-open');
  $('reader-content').classList.add('hidden');
  $('reader-empty').classList.remove('hidden');
  await loadAll(); await renderAll();
  if (window.innerWidth <= 760) setMobileView('inbox');
  refreshActive(false);
}

/* Alamat yang terbukti tidak bisa dipulihkan diganti otomatis dengan
   alamat baru yang terverifikasi dua kali login, folder/catatan sama.
   User tidak perlu lagi hapus-buat manual berulang kali. */
const repairedIds = new Set();
async function repairBrokenInbox(inbox) {
  if (!inbox || (inbox.provider === 'neverla' || inbox.provider === 'tempio') || repairedIds.has(inbox.id)) return null;
  repairedIds.add(inbox.id);
  const domain = (inbox.address.split('@')[1] || 'euploading.com');
  for (let i = 0; i < 5; i++) {
    const addr = randomName() + '@' + domain;
    try {
      const password = randomPassword();
      const account = await apiFetch(inbox.provider, '/accounts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ address: addr, password })
      });
      const cand = {
        id: uid(), provider: inbox.provider,
        address: (account && account.address) || addr, password,
        accountId: account && account.id ? account.id : null,
        token: null, folderId: inbox.folderId || null, note: inbox.note || '',
        createdAt: new Date().toISOString(), lastCheckedAt: new Date().toISOString(),
        status: 'ok', statusMsg: ''
      };
      await getToken(cand);
      cand.token = null;
      await getToken(cand);
      await dbPut('inboxes', cand);
      for (const m of await dbByInbox(inbox.id)) await dbDel('messages', m.key);
      await dbDel('inboxes', inbox.id);
      rememberDeletedAddress(inbox.id);
      if (isUuid(inbox.id)) queueDelete({ type: 'address', id: inbox.id });
      state.activeInboxId = cand.id;
      localStorage.setItem('tm-active-inbox', cand.id);
      await loadAll(); await renderAll();
      queueAccountSync();
      toast('Alamat rusak diganti otomatis: ' + cand.address + ' aktif dan siap dipakai.', 'ok');
      return cand;
    } catch (e) {
      await new Promise((r) => setTimeout(r, e.status === 429 ? 15000 : 1500));
    }
  }
  return null;
}

async function refreshActive(manual) {
  const inbox = activeInbox();
  if (!inbox || state.syncing) return;
  state.syncing = true;
  const btn = $('btn-refresh');
  btn.disabled = true; btn.textContent = '⟳ Mengecek…';
  try {
    const fresh = await syncInbox(inbox, { silent: !manual && false });
    await loadAll(); await renderAll();
    if (manual && !fresh.length) toast('Kotak masuk sudah terbaru. Belum ada email baru.');
  } catch (e) {
    inbox.status = 'error'; inbox.statusMsg = e.message;
    await refreshStoredPassword(inbox);
    await dbPut('inboxes', inbox);
    setNet(false); renderAddressCard();
    if (/tidak bisa dipulihkan/.test(e.message)) { await repairBrokenInbox(inbox); }
    else if (manual) toast(e.message, 'err');
  } finally {
    state.syncing = false;
    btn.disabled = !activeInbox(); btn.textContent = '⟳ Perbarui Kotak Masuk';
  }
}
async function checkAll(manual) {
  if (state.checkingAll || !state.inboxes.length) {
    if (manual && !state.inboxes.length) toast('Belum ada alamat tersimpan untuk dicek.');
    return;
  }
  state.checkingAll = true;
  const btn = $('btn-check-all');
  btn.disabled = true; btn.textContent = '⟳ Mengecek semua…';
  let ok = 0, fail = 0, freshTotal = 0;
  for (let idx = 0; idx < state.inboxes.length; idx++) {
    const inbox = state.inboxes[idx];
    if (idx > 0) await new Promise((r) => setTimeout(r, 1200)); /* jeda sopan, hormati rate limit */
    try { freshTotal += (await syncInbox(inbox, {})).length; ok++; }
    catch (e) {
      inbox.status = 'error'; inbox.statusMsg = e.message;
      await refreshStoredPassword(inbox);
      await dbPut('inboxes', inbox);
      if (/tidak bisa dipulihkan/.test(e.message) && await repairBrokenInbox(inbox)) ok++;
      else fail++;
    }
  }
  state.checkingAll = false;
  btn.disabled = false; btn.textContent = '⟳ Cek Semua';
  await loadAll(); await renderAll();
  if (manual) {
    toast(fail
      ? ok + ' alamat aktif, ' + fail + ' gagal dicek (arsipnya tetap aman).'
      : 'Semua ' + ok + ' alamat aktif di server.' + (freshTotal ? ' ' + freshTotal + ' email baru masuk.' : ''),
      fail ? 'err' : 'ok');
  }
}
/* Buat alamat */
const NAME_WORDS = ['bintang', 'senja', 'kopi', 'hujan', 'langit', 'ombak', 'rimba', 'cahaya', 'angin', 'bulan', 'surya', 'taman', 'sungai', 'awan', 'karang', 'melati', 'kenanga', 'laras', 'bayu', 'fajar'];
function randomName() {
  const w = NAME_WORDS[Math.floor(Math.random() * NAME_WORDS.length)];
  const w2 = NAME_WORDS[Math.floor(Math.random() * NAME_WORDS.length)];
  return w + w2 + Math.floor(100 + Math.random() * 900);
}
function randomPassword() {
  /* Alfanumerik saja: karakter khusus pernah membuat token ditolak server. */
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const buf = new Uint8Array(22); crypto.getRandomValues(buf);
  return [...buf].map((b) => chars[b % chars.length]).join('');
}
async function loadDomainOptions() {
  const provider = $('new-provider').value;
  const sel = $('new-domain');
  sel.innerHTML = '<option value="">Memuat domain…</option>';
  try {
    const domains = await fetchDomains(provider);
    sel.innerHTML = domains.map((d) => '<option value="' + esc(d) + '">@' + esc(d) + '</option>').join('') ||
      '<option value="">Tidak ada domain aktif</option>';
    setNet(true);
  } catch (e) {
    sel.innerHTML = '<option value="">Gagal memuat domain</option>';
    showNewError(e.message); setNet(false);
  }
  updateNewPreview();
}
function updateNewPreview() {
  const name = $('new-username').value.trim().toLowerCase();
  const domain = $('new-domain').value;
  $('new-preview').textContent = name && domain ? name + '@' + domain : 'Alamatmu akan tampil di sini';
}
function showNewError(msg) {
  const el = $('new-error');
  if (msg) { el.textContent = msg; el.classList.remove('hidden'); }
  else el.classList.add('hidden');
}
async function openNewInbox() {
  showNewError('');
  if (!$('new-username').value) $('new-username').value = randomName();
  openModal('modal-new');
  await loadDomainOptions();
}
async function createInbox() {
  const provider = $('new-provider').value;
  const username = $('new-username').value.trim().toLowerCase().replace(/\./g, '');
  const domain = $('new-domain').value;
  if (!/^[a-z0-9][a-z0-9._-]{1,40}$/.test(username)) {
    showNewError('Nama alamat hanya boleh huruf kecil, angka, titik, strip, atau garis bawah (2–41 karakter).');
    return;
  }
  if (!domain) { showNewError('Domain belum termuat. Tunggu sebentar atau ganti penyedia.'); return; }
  const address = username + '@' + domain;
  if (state.inboxes.some((i) => i.address === address && i.provider === provider)) {
    showNewError('Alamat itu sudah ada di daftar tersimpanmu.');
    return;
  }
  const btn = $('btn-new-create');
  btn.disabled = true; btn.textContent = 'Membuat…'; showNewError('');
  try {
    /* Coba sampai dapat alamat yang TERBUKTI bisa login: nama pilihan
       user dulu, lalu nama acak. Alamat gagal tidak pernah disimpan. */
    let inbox = null, lastError = null;
    const names = [username];
    for (let i = 0; i < 4; i++) names.push(randomName().replace(/\./g, ''));
    for (const name of names) {
      const addr = name + '@' + domain;
      if (state.inboxes.some((i) => i.address === addr && i.provider === provider)) continue;
      try {
        const password = randomPassword();
        const account = (provider === 'neverla' || provider === 'tempio') ? null : await apiFetch(provider, '/accounts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address: addr, password })
        });
        const candidate = {
          id: uid(), provider, address: (account && account.address) || addr, password,
          accountId: account && account.id ? account.id : null,
          token: null, tokenAt: null, folderId: null, note: '',
          createdAt: new Date().toISOString(), lastCheckedAt: null, status: 'unknown'
        };
        if (provider === 'neverla') {
          await apiFetch('neverla', '/api/v1/mailbox?address=' + encodeURIComponent(addr));
          candidate.pwVerifiedAt = Date.now();
        } else if (provider === 'tempio') {
          const made = await apiFetch('tempio', '/api/v3/email/new', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name, domain: domain, min_name_length: 10, max_name_length: 10 })
          });
          candidate.address = made.email;
          candidate.password = made.token;
          candidate.pwVerifiedAt = Date.now();
        } else {
          await getToken(candidate);
          candidate.token = null;
          await getToken(candidate);
        }
        candidate.status = 'ok'; candidate.statusMsg = '';
        candidate.lastCheckedAt = new Date().toISOString();
        inbox = candidate;
        break;
      } catch (e) {
        lastError = e;
        if (e.status === 429) await new Promise((r) => setTimeout(r, 15000));
        else await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (!inbox) {
      showNewError('Belum berhasil membuat alamat yang aktif (' + (lastError ? lastError.message : 'server tidak menjawab') +
        '). Tunggu sekitar 1 menit lalu tekan Buat lagi, atau ganti penyedia ke Mail.gw.');
      return;
    }
    const address = inbox.address;
    let loginError = null;
    await dbPut('inboxes', inbox);
    closeModal('modal-new');
    $('new-username').value = '';
    await loadAll();
    state.activeInboxId = inbox.id;
    localStorage.setItem('tm-active-inbox', inbox.id);
    await loadAll(); await renderAll();
    if (window.innerWidth <= 760) setMobileView('inbox');
    if (loginError) {
      toast('Alamat ' + address + ' dibuat dan tersimpan, tapi login ke server ditolak: ' + loginError.message +
        ' Tekan Cek Semua nanti untuk mencoba lagi, atau buat alamat di penyedia lain.', 'err');
    } else {
      toast('Alamat ' + address + ' dibuat, aktif, dan tersimpan. Tekan Salin untuk memakainya.', 'ok');
    }
    setNet(true);
    queueAccountSync();
  } catch (e) {
    showNewError(e.message); setNet(e.status !== 0);
  } finally {
    btn.disabled = false; btn.textContent = 'Buat & Simpan';
  }
}
/* Folder */
let editingFolderId = null, selectedFolderColor = FOLDER_COLORS[0], moveTargetInboxId = null, noteTargetInboxId = null, menuInboxId = null;
function renderFolderColors() {
  $('folder-colors').innerHTML = FOLDER_COLORS.map((c) =>
    '<button class="color-dot' + (c === selectedFolderColor ? ' selected' : '') +
    '" data-color="' + c + '" style="background:' + c + '" title="' + c + '"></button>').join('');
  $('folder-colors').querySelectorAll('[data-color]').forEach((b) => b.onclick = () => {
    selectedFolderColor = b.getAttribute('data-color'); renderFolderColors();
  });
}
function openFolderModal(folderId) {
  editingFolderId = folderId || null;
  const folder = state.folders.find((f) => f.id === folderId);
  $('folder-modal-title').textContent = folder ? 'Ganti Nama Folder' : 'Buat Folder Baru';
  $('folder-name').value = folder ? folder.name : '';
  selectedFolderColor = folder ? folder.color : FOLDER_COLORS[state.folders.length % FOLDER_COLORS.length];
  $('folder-error').classList.add('hidden');
  renderFolderColors();
  openModal('modal-folder');
  setTimeout(() => $('folder-name').focus(), 60);
}
async function saveFolder() {
  const name = $('folder-name').value.trim();
  const err = $('folder-error');
  if (!name) { err.textContent = 'Nama folder tidak boleh kosong.'; err.classList.remove('hidden'); return; }
  if (state.folders.some((f) => f.name.toLowerCase() === name.toLowerCase() && f.id !== editingFolderId)) {
    err.textContent = 'Sudah ada folder bernama "' + name + '". Pakai nama lain ya.';
    err.classList.remove('hidden'); return;
  }
  if (editingFolderId) {
    const folder = state.folders.find((f) => f.id === editingFolderId);
    folder.name = name; folder.color = selectedFolderColor;
    await dbPut('folders', folder);
    toast('Folder diganti nama jadi "' + name + '".', 'ok');
  } else {
    await dbPut('folders', { id: uid(), name, color: selectedFolderColor, createdAt: new Date().toISOString() });
    toast('Folder "' + name + '" dibuat. Pindahkan alamat ke folder ini lewat menu ⋮ pada alamat.', 'ok');
  }
  closeModal('modal-folder');
  await loadAll(); await renderAll();
  queueAccountSync();
  if (moveTargetInboxId && !$('modal-move').classList.contains('hidden')) { /* tidak terjadi */ }
}
async function deleteFolder(folderId) {
  const folder = state.folders.find((f) => f.id === folderId);
  if (!folder) return;
  const count = state.inboxes.filter((i) => i.folderId === folderId).length;
  const ok = await askConfirm('Hapus folder "' + folder.name + '"?',
    count + ' alamat di folder ini TIDAK ikut terhapus — mereka pindah ke "Tanpa Folder" dan emailnya tetap tersimpan.',
    'Ya, hapus folder');
  if (!ok) return;
  for (const inbox of state.inboxes.filter((i) => i.folderId === folderId)) {
    inbox.folderId = null; await dbPut('inboxes', inbox);
  }
  await dbDel('folders', folderId);
  if (isUuid(folderId)) queueDelete({ type: 'folder', id: folderId });
  await loadAll(); await renderAll();
  queueAccountSync();
  toast('Folder "' + folder.name + '" dihapus. Alamatnya aman di Tanpa Folder.', 'ok');
}
function openMoveModal(inboxId) {
  moveTargetInboxId = inboxId;
  const inbox = state.inboxes.find((i) => i.id === inboxId);
  $('move-address-text').textContent = inbox.address + (inbox.note ? ' — ' + inbox.note : '');
  const rows = [{ id: null, name: 'Tanpa Folder', color: '#475569' }].concat(state.folders);
  $('move-folder-list').innerHTML = rows.map((f) => {
    const count = state.inboxes.filter((i) => (i.folderId || null) === f.id).length;
    const current = (inbox.folderId || null) === f.id;
    return '<button class="move-item' + (current ? ' current' : '') + '" data-move-to="' + (f.id || '') + '">' +
      '<span class="folder-dot" style="background:' + esc(f.color) + '"></span>' + esc(f.name) +
      '<span class="muted small">' + count + ' alamat</span>' +
      (current ? '<span class="check">✓ sekarang</span>' : '') + '</button>';
  }).join('') + (!state.folders.length ? '<p class="muted small">Belum ada folder. Buat folder baru dulu, misalnya folder "X".</p>' : '');
  $('move-folder-list').querySelectorAll('[data-move-to]').forEach((b) => b.onclick = async () => {
    inbox.folderId = b.getAttribute('data-move-to') || null;
    await dbPut('inboxes', inbox);
    queueAccountSync();
    closeModal('modal-move');
    await loadAll(); await renderAll();
    const fname = inbox.folderId ? (state.folders.find((f) => f.id === inbox.folderId) || {}).name : 'Tanpa Folder';
    toast(inbox.address + ' dipindah ke folder "' + fname + '".', 'ok');
  });
  openModal('modal-move');
}
function openNoteModal(inboxId) {
  noteTargetInboxId = inboxId;
  const inbox = state.inboxes.find((i) => i.id === inboxId);
  $('note-address-text').textContent = inbox.address;
  $('note-text').value = inbox.note || '';
  openModal('modal-note');
  setTimeout(() => $('note-text').focus(), 60);
}
function openAddressMenu(inboxId) {
  menuInboxId = inboxId;
  const inbox = state.inboxes.find((i) => i.id === inboxId);
  if (!inbox) return;
  const folder = state.folders.find((f) => f.id === inbox.folderId);
  $('am-address-text').textContent = inbox.address;
  $('am-meta-text').textContent = PROVIDERS[inbox.provider].name +
    ' · Folder: ' + (folder ? folder.name : 'Tanpa Folder') +
    (inbox.note ? ' · ' + inbox.note : '') +
    ' · Dibuat ' + fmtDate(inbox.createdAt);
  openModal('modal-address-menu');
}
async function deleteInbox(inboxId) {
  const inbox = state.inboxes.find((i) => i.id === inboxId);
  if (!inbox) return;
  const msgs = await dbByInbox(inboxId);
  const ok = await askConfirm('Hapus alamat ini?',
    inbox.address + ' dan ' + msgs.length + ' email tersimpannya akan dihapus dari aplikasi. Ini satu-satunya cara alamat hilang — aplikasi tidak pernah menghapus sendiri.',
    'Ya, hapus alamat',
    '<label class="switch-wrap" style="margin-top:12px"><input type="checkbox" id="confirm-delete-server" checked>' +
    '<span class="switch"></span><span class="switch-label">Hapus juga akunnya di server ' + PROVIDERS[inbox.provider].name + '</span></label>');
  if (!ok) return;
  const alsoServer = true; /* checkbox dibaca sebelum modal tertutup di bawah */
  const checkbox = document.querySelector('#confirm-extra #confirm-delete-server');
  const wantServer = checkbox ? checkbox.checked : alsoServer;
  if (wantServer) {
    try {
      if (!inbox.accountId) { await getToken(inbox); }
      if (inbox.accountId) await authFetch(inbox, '/accounts/' + encodeURIComponent(inbox.accountId), { method: 'DELETE' });
    } catch (e) { toast('Akun di server gagal dihapus (' + e.message + '), tapi tetap dihapus dari aplikasi.', 'err'); }
  }
  for (const m of msgs) {
    await dbDel('messages', m.key);
    for (const a of (m.attachments || [])) await dbDel('attachments', m.key + '|' + a.id);
  }
  await dbDel('inboxes', inboxId);
  rememberDeletedAddress(inboxId);
  if (isUuid(inboxId)) queueDelete({ type: 'address', id: inboxId });
  if (state.activeInboxId === inboxId) { state.activeInboxId = null; localStorage.removeItem('tm-active-inbox'); }
  await loadAll(); await renderAll();
  toast('Alamat ' + inbox.address + ' dihapus.', 'ok');
}

/* ---------------- Hapus email, .eml, cadangan ---------------- */
async function deleteMessage(msg) {
  const inbox = state.inboxes.find((i) => i.id === msg.inboxId) || activeInbox();
  if (!msg) return;
  const ok = await askConfirm('Hapus pesan ini?',
    '"' + msg.subject + '" dari ' + (msg.fromName || msg.fromAddr || 'pengirim') +
    ' akan dihapus dari arsip aplikasi' + (inbox ? ' dan dicoba dihapus dari server ' + PROVIDERS[inbox.provider].name : '') +
    '. Alamat emailnya sendiri tidak ikut terhapus.',
    'Ya, hapus pesan');
  if (!ok) return;
  let serverOk = true;
  if (inbox) {
    try { await authFetch(inbox, '/messages/' + encodeURIComponent(msg.serverId), { method: 'DELETE' }); }
    catch (e) { serverOk = false; }
  }
  await dbDel('messages', msg.key);
  if (isUuid(msg.inboxId)) queueDelete({ type: 'message', addressId: msg.inboxId, remoteId: String(msg.serverId) });
  for (const a of (msg.attachments || [])) await dbDel('attachments', msg.key + '|' + a.id);
  if (state.activeMessageKey === msg.key) {
    state.activeMessageKey = null;
    document.body.classList.remove('reader-open');
    $('reader-content').classList.add('hidden');
    $('reader-empty').classList.remove('hidden');
  }
  await loadAll(); await renderAll();
  toast(serverOk ? 'Pesan dihapus.' :
    'Pesan dihapus dari aplikasi. Di server gagal dihapus (mungkin sudah hilang di sana), jadi bisa muncul lagi saat alamat dicek dari perangkat lain.',
    serverOk ? 'ok' : 'err');
}
async function deleteActiveMessage() {
  const msg = state.messages.find((m) => m.key === state.activeMessageKey);
  if (msg) deleteMessage(msg);
}
async function downloadEml() {
  const msg = state.messages.find((m) => m.key === state.activeMessageKey);
  const inbox = activeInbox();
  if (!msg) return;
  const safeName = (msg.subject || 'email').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'email';
  try {
    let blob = null;
    if (inbox) {
      try {
        const res = await authFetch(inbox, '/messages/' + encodeURIComponent(msg.serverId) + '/download', { raw: true });
        blob = await res.blob();
        if (blob.type && blob.type.includes('json')) {
          const j = JSON.parse(await blob.text());
          if (j && j.data) blob = new Blob([j.data], { type: 'message/rfc822' });
        }
      } catch (e) { blob = null; }
    }
    if (!blob) {
      const raw = 'From: ' + (msg.fromName || '') + ' <' + (msg.fromAddr || '') + '>\r\n' +
        'Subject: ' + msg.subject + '\r\nDate: ' + msg.date + '\r\n' +
        'Content-Type: text/plain; charset=utf-8\r\n\r\n' +
        (msg.text || htmlToText((msg.html || []).join('\n')) || msg.intro || '');
      blob = new Blob([raw], { type: 'message/rfc822' });
    }
    await bridgeSaveFile(safeName + '.eml', blob);
    toast('File .eml tersimpan.', 'ok');
  } catch (e) { toast('Gagal mengunduh .eml: ' + e.message, 'err'); }
}
async function exportBackup() {
  const folders = await dbAll('folders');
  const inboxes = (await dbAll('inboxes')).map((i) => Object.assign({}, i, { token: null }));
  const messages = await dbAll('messages');
  const data = {
    app: 'TempMail', version: APP_VERSION, exportedAt: new Date().toISOString(),
    folders, inboxes, messages
  };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 10);
  await bridgeSaveFile('TempMail-Cadangan-' + stamp + '.json', blob);
  toast('Cadangan tersimpan: ' + inboxes.length + ' alamat, ' + folders.length + ' folder, ' + messages.length + ' email. Jaga file ini baik-baik, isinya ada kata sandi.', 'ok');
}
async function importBackup(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || data.app !== 'TempMail' || !Array.isArray(data.inboxes)) {
      throw new Error('File itu bukan cadangan Temp Mail.');
    }
    const folderIdMap = {};
    const existingFolders = await dbAll('folders');
    for (const f of (data.folders || [])) {
      const same = existingFolders.find((x) => x.name.toLowerCase() === String(f.name).toLowerCase());
      if (same) folderIdMap[f.id] = same.id;
      else {
        const nf = { id: uid(), name: f.name, color: f.color || FOLDER_COLORS[0], createdAt: f.createdAt || new Date().toISOString() };
        await dbPut('folders', nf); folderIdMap[f.id] = nf.id;
      }
    }
    const existingInboxes = await dbAll('inboxes');
    const inboxIdMap = {};
    let addedInboxes = 0;
    for (const i of data.inboxes) {
      const same = existingInboxes.find((x) => x.address === i.address && x.provider === i.provider);
      if (same) { inboxIdMap[i.id] = same.id; continue; }
      const ni = Object.assign({}, i, {
        id: uid(), token: null,
        folderId: i.folderId ? (folderIdMap[i.folderId] || null) : null
      });
      await dbPut('inboxes', ni); inboxIdMap[i.id] = ni.id; addedInboxes++;
    }
    let addedMessages = 0;
    const existingKeys = new Set((await dbAll('messages')).map((m) => m.key));
    for (const m of (data.messages || [])) {
      const newInboxId = inboxIdMap[m.inboxId];
      if (!newInboxId) continue;
      const key = newInboxId + '|' + m.serverId;
      if (existingKeys.has(key)) continue;
      await dbPut('messages', Object.assign({}, m, { key, inboxId: newInboxId }));
      addedMessages++;
    }
    closeModal('modal-backup');
    await loadAll(); await renderAll();
    queueAccountSync();
    toast('Impor selesai: ' + addedInboxes + ' alamat baru, ' + addedMessages + ' email baru ditambahkan. Data lama tidak ditimpa.', 'ok');
    checkAll(false);
  } catch (e) { toast('Gagal impor cadangan: ' + e.message, 'err'); }
}


/* ---------------- Akun & sinkron (Supabase) ----------------
   Login email+password, data sama di PC/HP/web. Alamat/folder/email lokal
   yang sudah ada ikut naik ke akun (migrasi) dan tidak pernah dihapus
   sendiri oleh sinkronisasi: ketiadaan di server tidak menghapus lokal. */
const SUPABASE_URL = 'https://cwavsrbayepsydttfgpy.supabase.co';
const SUPABASE_KEY = 'sb_publishable_ga1h0iYNiz-5om3SzUA9Cw_qKO-agPJ';
const SB_SESSION_KEY = 'tm-sb-session';
const SB_QUEUE_KEY = 'tm-sb-pending-deletes';
let sbSession = null;
try { sbSession = JSON.parse(localStorage.getItem(SB_SESSION_KEY) || 'null'); } catch (e) { sbSession = null; }
let accountSyncing = false;
let accountSyncPending = false;
let accountSyncTimer = null;
const isUuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const providerToServer = (p) => (p === 'mailgw' ? 'mail.gw' : p === 'neverla' ? 'neverla' : p === 'tempio' ? 'tempio' : 'mail.tm');
const providerFromServer = (p) => (p === 'mail.gw' || p === 'mailgw' ? 'mailgw' : p === 'neverla' ? 'neverla' : p === 'tempio' ? 'tempio' : 'mailtm');

function setSyncStatus(text, kind) {
  const el = $('sync-status');
  if (el) { el.textContent = text; el.className = 'account-sync' + (kind ? ' ' + kind : ''); }
  const btn = $('btn-sync');
  if (btn) btn.title = text;
}
function renderAccount() {
  const emailEl = $('account-email');
  if (emailEl) emailEl.textContent = sbSession && sbSession.email ? sbSession.email : 'Belum masuk';
  const gate = $('auth-gate');
  if (gate) gate.classList.toggle('hidden', !!sbSession);
}
function saveSession(s) {
  sbSession = s;
  if (s) localStorage.setItem(SB_SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SB_SESSION_KEY);
  renderAccount();
}
function sessionFromAuth(data, emailFallback) {
  if (!data || !data.access_token) return null;
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token || '',
    expires_at: data.expires_at || (Math.floor(Date.now() / 1000) + (data.expires_in || 3600)),
    email: (data.user && data.user.email) || emailFallback || '',
    user_id: (data.user && data.user.id) || ''
  };
}
async function sbRequest(path, opts, retryAuth) {
  opts = opts || {};
  const headers = Object.assign({ apikey: SUPABASE_KEY }, opts.headers || {});
  if (sbSession && sbSession.access_token && opts.auth !== false) {
    headers.Authorization = 'Bearer ' + sbSession.access_token;
  }
  if (opts.body) headers['Content-Type'] = 'application/json';
  let res;
  try {
    res = await nativeRequest(SUPABASE_URL + path, opts.method || 'GET', headers, opts.body || '');
  } catch (e) {
    const err = new Error('Tidak bisa menghubungi server akun. Periksa koneksi internetmu.');
    err.status = 0; throw err;
  }
  const text = res.text != null ? res.text : new TextDecoder().decode(base64ToBytes(res.base64));
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { /* bukan JSON */ }
  if (res.status === 401 && retryAuth !== false && sbSession && sbSession.refresh_token &&
      !path.startsWith('/auth/v1/token')) {
    if (await refreshSession()) return sbRequest(path, opts, false);
  }
  if (res.status < 200 || res.status >= 300) {
    let msg = (data && (data.msg || data.message || data.error_description || data.error)) ||
      ('Server akun menjawab ' + res.status + '.');
    if (/invalid login credentials/i.test(msg)) msg = 'Email atau password salah.';
    else if (/already registered|already been registered/i.test(msg)) msg = 'Email itu sudah terdaftar. Tekan tab Masuk untuk login.';
    else if (/password.*(at least|weak|short)/i.test(msg)) msg = 'Password terlalu pendek/lemah. Pakai minimal 6 karakter, lebih baik campuran huruf dan angka.';
    else if (/email.*confirm|confirm.*email/i.test(msg)) msg = 'Email belum dikonfirmasi. Buka email kamu dan klik link konfirmasi, lalu masuk lagi.';
    else if (/rate limit|too many/i.test(msg)) msg = 'Terlalu sering mencoba. Tunggu sebentar, lalu coba lagi.';
    const err = new Error(msg); err.status = res.status; throw err;
  }
  return data;
}
async function refreshSession() {
  if (!sbSession || !sbSession.refresh_token) return false;
  try {
    const data = await sbRequest('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', auth: false,
      body: JSON.stringify({ refresh_token: sbSession.refresh_token })
    }, false);
    const s = sessionFromAuth(data, sbSession.email);
    if (!s) return false;
    if (!s.user_id) s.user_id = sbSession.user_id;
    saveSession(s);
    return true;
  } catch (e) {
    if (e.status === 400 || e.status === 401) saveSession(null);
    return false;
  }
}
async function ensureSession() {
  if (!sbSession) return false;
  if (sbSession.expires_at && sbSession.expires_at * 1000 < Date.now() + 60000) {
    return refreshSession();
  }
  return true;
}
/* --- antrean hapus (tombstone) supaya penghapusan tetap sampai ke server
       walau sedang offline saat user menghapus --- */
function pendingDeletes() {
  try { return JSON.parse(localStorage.getItem(SB_QUEUE_KEY) || '[]'); } catch (e) { return []; }
}
function setPendingDeletes(list) { localStorage.setItem(SB_QUEUE_KEY, JSON.stringify(list)); }
function queueDelete(op) {
  const list = pendingDeletes();
  list.push(op);
  setPendingDeletes(list);
  queueAccountSync();
}
/* Id alamat yang sudah dihapus user, diingat di perangkat ini. Tanpa
   ini, perangkat lain yang sinkronnya mulai sebelum tanda hapus
   sampai bisa mendorong ulang baris lama dan menghidupkan alamat
   yang sudah dihapus. Dengan daftar ini, sinkron berikutnya
   memasang lagi tanda hapusnya dan tidak pernah mendorong barisnya. */
const SB_DELETED_KEY = 'tm-deleted-address-ids';
function deletedAddressIds() {
  try { return new Set(JSON.parse(localStorage.getItem(SB_DELETED_KEY) || '[]')); }
  catch (e) { return new Set(); }
}
function rememberDeletedAddress(id) {
  if (!id) return;
  const set = deletedAddressIds();
  if (set.has(id)) return;
  set.add(id);
  localStorage.setItem(SB_DELETED_KEY, JSON.stringify([...set].slice(-500)));
}
/* Skor memilih salinan terbaik bila alamat yang sama tersimpan dobel
   (mis. dibuat di dua perangkat sebelum sinkron). Salinan yang
   passwordnya terbukti bisa login menang; sisanya digabung. */
function inboxKeepScore(i) {
  return (i.pwVerifiedAt ? 8 : 0) + (i.status === 'ok' ? 4 : 0) +
    (i.token ? 2 : 0) + (i.note && i.note !== '__dihapus__' ? 1 : 0);
}
function pickKeeper(group) {
  return [...group].sort((a, b) =>
    inboxKeepScore(b) - inboxKeepScore(a) ||
    String(b.createdAt || '').localeCompare(String(a.createdAt || '')))[0];
}
async function flushPendingDeletes() {
  let list = pendingDeletes();
  if (!list.length) return;
  const left = [];
  for (const op of list) {
    try {
      if (op.type === 'folder') await sbRequest('/rest/v1/folders?id=eq.' + encodeURIComponent(op.id), { method: 'DELETE' });
      else if (op.type === 'address') {
        /* Tandai terhapus di server supaya perangkat lain ikut
           menghapus dan tidak menghidupkannya lagi saat sinkron. */
        await sbRequest('/rest/v1/addresses?id=eq.' + encodeURIComponent(op.id), {
          method: 'PATCH', headers: { Prefer: 'return=minimal' },
          body: JSON.stringify({ note: '__dihapus__' })
        });
      }
      else if (op.type === 'message') {
        await sbRequest('/rest/v1/messages?address_id=eq.' + encodeURIComponent(op.addressId) +
          '&remote_id=eq.' + encodeURIComponent(op.remoteId), { method: 'DELETE' });
      }
    } catch (e) { left.push(op); }
  }
  setPendingDeletes(left);
  if (left.length) throw new Error(left.length + ' penghapusan belum terkirim ke server akun.');
}
/* --- pemetaan baris server <-> lokal --- */
function folderToRow(f) { return { id: f.id, name: f.name, color: f.color || '#7c3aed' }; }
function addressToRow(i) {
  return {
    id: i.id, address: i.address, password: i.password,
    provider: providerToServer(i.provider),
    folder_id: i.folderId && isUuid(i.folderId) ? i.folderId : null,
    note: i.note || ''
  };
}
function messageToRow(m) {
  const codes = messageCodes(m);
  return {
    id: m.id, address_id: m.inboxId, remote_id: String(m.serverId),
    sender: m.fromName ? (m.fromName + ' <' + (m.fromAddr || '') + '>') : (m.fromAddr || ''),
    subject: m.subject || '', intro: m.intro || '',
    body_text: m.text || '', body_html: (m.html || []).join('\n'),
    code: codes.length ? codes[0] : null,
    is_read: !!m.seen, received_at: m.date || null
  };
}
function parseSender(sender) {
  const m = String(sender || '').match(/^(.*?)\s*<([^>]*)>$/);
  if (m) return { fromName: m[1].trim(), fromAddr: m[2].trim() };
  return { fromName: '', fromAddr: String(sender || '').trim() };
}
async function sbSelectAll(table) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const page = await sbRequest('/rest/v1/' + table +
      '?select=*&order=created_at.asc&limit=1000&offset=' + offset);
    rows.push(...(page || []));
    if (!page || page.length < 1000) break;
  }
  return rows;
}
async function sbUpsert(table, rows, onConflict) {
  for (let i = 0; i < rows.length; i += 100) {
    await sbRequest('/rest/v1/' + table + (onConflict ? '?on_conflict=' + onConflict : ''), {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + 100))
    });
  }
}
/* Migrasi id lama (bukan UUID) -> UUID, referensi ikut diperbarui.
   Tidak ada data yang dihapus; hanya id-nya diganti. */
async function migrateLocalIds() {
  const folders = await dbAll('folders');
  const inboxes = await dbAll('inboxes');
  const messages = await dbAll('messages');
  const folderMap = {};
  for (const f of folders) {
    if (!isUuid(f.id)) {
      const nid = crypto.randomUUID();
      folderMap[f.id] = nid;
      await dbDel('folders', f.id);
      f.id = nid;
      await dbPut('folders', f);
    }
  }
  const inboxMap = {};
  for (const i of inboxes) {
    let changed = false;
    if (i.folderId && folderMap[i.folderId]) { i.folderId = folderMap[i.folderId]; changed = true; }
    if (!isUuid(i.id)) {
      const nid = crypto.randomUUID();
      inboxMap[i.id] = nid;
      await dbDel('inboxes', i.id);
      i.id = nid;
      changed = true;
    }
    if (changed) await dbPut('inboxes', i);
  }
  for (const m of messages) {
    let changed = false;
    if (inboxMap[m.inboxId]) {
      const oldKey = m.key;
      m.inboxId = inboxMap[m.inboxId];
      m.key = m.inboxId + '|' + m.serverId;
      await dbDel('messages', oldKey);
      changed = true;
    }
    if (!isUuid(m.id)) { m.id = crypto.randomUUID(); changed = true; }
    if (changed) await dbPut('messages', m);
  }
  if (state.activeInboxId && inboxMap[state.activeInboxId]) {
    state.activeInboxId = inboxMap[state.activeInboxId];
    localStorage.setItem('tm-active-inbox', state.activeInboxId);
  }
  const collapsed = {};
  for (const [k, v] of Object.entries(state.collapsed || {})) collapsed[folderMap[k] || k] = v;
  state.collapsed = collapsed;
  localStorage.setItem('tm-collapsed', JSON.stringify(collapsed));
}
async function remapInboxId(oldId, newId) {
  if (oldId === newId) return;
  const inbox = (await dbAll('inboxes')).find((i) => i.id === oldId);
  if (!inbox) return;
  const msgs = await dbByInbox(oldId);
  await dbDel('inboxes', oldId);
  inbox.id = newId;
  await dbPut('inboxes', inbox);
  for (const m of msgs) {
    await dbDel('messages', m.key);
    m.inboxId = newId;
    m.key = newId + '|' + m.serverId;
    await dbPut('messages', m);
  }
  if (state.activeInboxId === oldId) {
    state.activeInboxId = newId;
    localStorage.setItem('tm-active-inbox', newId);
  }
}
async function syncAccount(manual) {
  if (!sbSession) { if (manual) toast('Masuk dulu dengan email + password untuk sinkron.'); return; }
  if (accountSyncing) { accountSyncPending = true; return; }
  accountSyncing = true;
  setSyncStatus('Menyinkronkan ke akun…');
  try {
    if (!(await ensureSession())) {
      setSyncStatus('Sesi masuk berakhir. Masuk lagi ya.', 'err');
      renderAccount();
      return;
    }
    await migrateLocalIds();
    await flushPendingDeletes();
    const [sFolders, sAddresses, sMessages] = await Promise.all([
      sbSelectAll('folders'), sbSelectAll('addresses'), sbSelectAll('messages')
    ]);
    /* Folder: server menang; folder lokal se-nama digabung ke id server. */
    let localFolders = await dbAll('folders');
    const serverFolderById = new Map(sFolders.map((f) => [f.id, f]));
    const serverFolderByName = new Map(sFolders.map((f) => [String(f.name).toLowerCase(), f]));
    for (const lf of [...localFolders]) {
      const byName = serverFolderByName.get(String(lf.name).toLowerCase());
      if (byName && byName.id !== lf.id) {
        for (const i of (await dbAll('inboxes')).filter((x) => x.folderId === lf.id)) {
          i.folderId = byName.id; await dbPut('inboxes', i);
        }
        await dbDel('folders', lf.id);
      }
    }
    localFolders = await dbAll('folders');
    for (const sf of sFolders) {
      const lf = localFolders.find((f) => f.id === sf.id);
      await dbPut('folders', {
        id: sf.id, name: sf.name, color: sf.color || '#7c3aed',
        createdAt: (lf && lf.createdAt) || sf.created_at || new Date().toISOString()
      });
    }
    /* Alamat: server menang untuk alamat yang sama; lokal saja naik.
       Pengecualian password: salinan lokal hanya menang bila
       passwordnya TERBUKTI bisa login (pwVerifiedAt dari getToken),
       bukan sekadar status 'ok' yang bisa datang dari token lama.
       Bila password lokal dan server beda dan belum ada bukti,
       buktikan dulu ke penyedia; yang terbukti yang dipakai.
       Bila pembuktian tidak bisa dilakukan (offline/dibatasi),
       baris itu tidak didorong naik sinkron ini supaya tidak ada
       password yang tertimpa tebakan. */
    const deletedIds = deletedAddressIds();
    const skipUpsertIds = new Set();
    let localInboxes = await dbAll('inboxes');
    for (const sa of sAddresses) {
      if (sa.note === '__dihapus__' || deletedIds.has(sa.id)) {
        rememberDeletedAddress(sa.id);
        if (sa.note !== '__dihapus__') {
          /* Alamat yang sudah dihapus hidup lagi gara-gara perangkat
             lain mendorong baris lama: pasang lagi tanda hapusnya. */
          try {
            await sbRequest('/rest/v1/addresses?id=eq.' + encodeURIComponent(sa.id), {
              method: 'PATCH', headers: { Prefer: 'return=minimal' },
              body: JSON.stringify({ note: '__dihapus__' })
            });
          } catch (e) { /* dicoba lagi sinkron berikutnya */ }
        }
        const dead = localInboxes.find((i) => i.id === sa.id);
        if (dead) {
          for (const m of await dbByInbox(dead.id)) await dbDel('messages', m.key);
          await dbDel('inboxes', dead.id);
          localInboxes = localInboxes.filter((i) => i.id !== sa.id);
        }
        continue;
      }
      let li = localInboxes.find((i) => i.id === sa.id) ||
        localInboxes.find((i) => (i.address === sa.address || i.address === noDotAddress(sa.address)) &&
          providerToServer(i.provider) === sa.provider);
      if (li && li.id !== sa.id) { await remapInboxId(li.id, sa.id); li = Object.assign({}, li, { id: sa.id }); }
      const correctedAddress = (li && li.address === noDotAddress(sa.address)) ? li.address : sa.address;
      let password = (li && li.password) ? li.password : sa.password;
      let pwVerifiedAt = li ? (li.pwVerifiedAt || null) : null;
      const merged = Object.assign({}, li || {}, {
        id: sa.id, address: correctedAddress, password, pwVerifiedAt,
        provider: providerFromServer(sa.provider),
        folderId: sa.folder_id || null, note: sa.note || '',
        token: li ? li.token : null,
        accountId: li ? li.accountId : null,
        createdAt: (li && li.createdAt) || sa.created_at || new Date().toISOString(),
        lastCheckedAt: li ? li.lastCheckedAt : null,
        status: li ? li.status : 'unknown', statusMsg: li ? li.statusMsg : ''
      });
      await dbPut('inboxes', merged);
      localInboxes = localInboxes.filter((i) => i.id !== sa.id).concat([merged]);
    }
    /* Alamat dobel (nama+penyedia sama, id beda) membuat dorongan
       sinkron ditolak server akun dan SELURUH sinkron gagal.
       Gabung jadi satu salinan terbaik; email salinan lain pindah
       ke salinan yang dipertahankan, id dobel ditandai terhapus. */
    {
      const groups = new Map();
      for (const i of await dbAll('inboxes')) {
        const key = providerToServer(i.provider) + '|' + String(i.address).toLowerCase();
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      }
      for (const group of groups.values()) {
        if (group.length < 2) continue;
        const keeper = pickKeeper(group);
        for (const dup of group) {
          if (dup.id === keeper.id) continue;
          for (const m of await dbByInbox(dup.id)) {
            const moved = Object.assign({}, m, {
              inboxId: keeper.id, key: keeper.id + '|' + m.serverId
            });
            await dbDel('messages', m.key);
            await dbPut('messages', moved);
          }
          if (!keeper.note && dup.note && dup.note !== '__dihapus__') keeper.note = dup.note;
          if (!keeper.folderId && dup.folderId) keeper.folderId = dup.folderId;
          await dbDel('inboxes', dup.id);
          rememberDeletedAddress(dup.id);
          if (isUuid(dup.id)) queueDelete({ type: 'address', id: dup.id });
          if (state.activeInboxId === dup.id) {
            state.activeInboxId = keeper.id;
            localStorage.setItem('tm-active-inbox', keeper.id);
          }
        }
        await dbPut('inboxes', keeper);
      }
    }
    /* Pesan: gabung per address_id+remote_id; status dibaca tidak mundur. */
    const localMessages = await dbAll('messages');
    const localByKey = new Map(localMessages.map((m) => [m.inboxId + '|' + m.serverId, m]));
    for (const sm of sMessages) {
      const key = sm.address_id + '|' + sm.remote_id;
      const lm = localByKey.get(key);
      const sender = parseSender(sm.sender);
      const serverHasBody = !!(sm.body_text || sm.body_html);
      const merged = Object.assign({}, lm || {}, {
        id: sm.id, key, inboxId: sm.address_id, serverId: sm.remote_id,
        fromName: sender.fromName || (lm && lm.fromName) || '',
        fromAddr: sender.fromAddr || (lm && lm.fromAddr) || '',
        subject: sm.subject || (lm && lm.subject) || '(tanpa judul)',
        intro: sm.intro || (lm && lm.intro) || '',
        date: sm.received_at || (lm && lm.date) || sm.created_at,
        seen: !!((lm && lm.seen) || sm.is_read),
        hasAttachments: lm ? lm.hasAttachments : false,
        attachments: lm ? (lm.attachments || []) : [],
        text: serverHasBody ? (sm.body_text || '') : ((lm && lm.text) || ''),
        html: serverHasBody ? (sm.body_html ? [sm.body_html] : []) : ((lm && lm.html) || []),
        archived: !!((lm && lm.archived) || serverHasBody),
        archivedAt: (lm && lm.archivedAt) || sm.created_at,
        codes: sm.code ? [sm.code] : ((lm && lm.codes) || [])
      });
      await dbPut('messages', merged);
      localByKey.set(key, merged);
    }
    /* Naikkan semua yang lokal (termasuk hasil gabungan) ke server,
       kecuali alamat yang sudah dihapus user dan baris yang
       passwordnya belum terbukti mana yang benar. */
    const upFolders = await dbAll('folders');
    const allInboxes = await dbAll('inboxes');
    const upInboxes = allInboxes.filter((i) =>
      !deletedAddressIds().has(i.id) && !skipUpsertIds.has(i.id));
    const upMessages = await dbAll('messages');
    await sbUpsert('folders', upFolders.map(folderToRow));
    await sbUpsert('addresses', upInboxes.map(addressToRow));
    const validAddressIds = new Set(upInboxes.map((i) => i.id));
    await sbUpsert('messages',
      upMessages.filter((m) => validAddressIds.has(m.inboxId) && isUuid(m.id)).map(messageToRow),
      'address_id,remote_id');
    const now = new Date();
    const hhmm = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setSyncStatus('Tersinkron ' + hhmm + ' · ' + allInboxes.length + ' alamat, ' +
      upFolders.length + ' folder, ' + upMessages.length + ' email', 'ok');
    await loadAll(); await renderAll();
    if (manual) toast('Sinkron selesai. Data akunmu sama di semua perangkat.', 'ok');
  } catch (e) {
    const offline = e.status === 0 || !navigator.onLine;
    setSyncStatus(offline ? 'Offline — sinkron dicoba lagi otomatis' : 'Gagal sinkron: ' + e.message, 'err');
    if (manual) toast(offline
      ? 'Sedang offline. Datamu tetap aman di perangkat ini dan akan tersinkron saat online lagi.'
      : 'Gagal sinkron: ' + e.message, 'err');
  } finally {
    accountSyncing = false;
    /* Perubahan yang datang saat sinkron berjalan (alamat baru,
       hapus alamat) tidak boleh hilang: sinkronkan sekali lagi. */
    if (accountSyncPending) { accountSyncPending = false; queueAccountSync(); }
  }
}
function queueAccountSync() {
  if (!sbSession) return;
  clearTimeout(accountSyncTimer);
  accountSyncTimer = setTimeout(() => syncAccount(false), 900);
}
/* --- UI masuk/daftar --- */
let authMode = 'login';
function setAuthMode(mode) {
  authMode = mode;
  $('auth-tab-login').classList.toggle('active', mode === 'login');
  $('auth-tab-register').classList.toggle('active', mode === 'register');
  $('auth-submit').textContent = mode === 'login' ? 'Masuk' : 'Daftar';
  $('auth-password').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  $('auth-error').classList.add('hidden');
}
function showAuthError(msg) {
  const el = $('auth-error');
  el.textContent = msg; el.classList.remove('hidden');
  $('auth-info').classList.add('hidden');
}
function showAuthInfo(msg) {
  const el = $('auth-info');
  el.textContent = msg; el.classList.remove('hidden');
  $('auth-error').classList.add('hidden');
}
async function handleAuthSubmit(e) {
  e.preventDefault();
  const email = $('auth-email').value.trim().toLowerCase();
  const password = $('auth-password').value;
  const btn = $('auth-submit');
  btn.disabled = true;
  btn.textContent = authMode === 'login' ? 'Masuk…' : 'Mendaftar…';
  try {
    if (authMode === 'register') {
      const data = await sbRequest('/auth/v1/signup', {
        method: 'POST', auth: false,
        body: JSON.stringify({ email, password })
      }, false);
      const s = sessionFromAuth(data, email);
      if (!s) {
        showAuthInfo('Pendaftaran diterima. Buka email ' + email +
          ' dan klik link konfirmasi dari Supabase, lalu masuk di sini dengan email + password yang sama.');
        setAuthMode('login');
        return;
      }
      saveSession(s);
      toast('Akun dibuat dan kamu sudah masuk sebagai ' + email + '.', 'ok');
    } else {
      const data = await sbRequest('/auth/v1/token?grant_type=password', {
        method: 'POST', auth: false,
        body: JSON.stringify({ email, password })
      }, false);
      const s = sessionFromAuth(data, email);
      if (!s) throw new Error('Server akun tidak mengembalikan sesi. Coba lagi ya.');
      saveSession(s);
      toast('Selamat datang, ' + email + '.', 'ok');
    }
    $('auth-password').value = '';
    await loadAll(); await renderAll();
    await syncAccount(false);
    if (state.inboxes.length) checkAll(false);
  } catch (err) {
    showAuthError(err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === 'login' ? 'Masuk' : 'Daftar';
  }
}
async function logout() {
  const ok = await askConfirm('Keluar dari akun?',
    'Alamat, folder, dan email tetap tersimpan di akunmu dan di perangkat ini. Masuk lagi dengan email + password yang sama untuk sinkron kembali.',
    'Ya, keluar');
  if (!ok) return;
  try { await sbRequest('/auth/v1/logout', { method: 'POST' }, false); } catch (e) { /* sesi lokal tetap dibuang */ }
  saveSession(null);
  setSyncStatus('Belum masuk — sinkron berhenti');
  toast('Sudah keluar. Datamu tetap aman di akun dan perangkat ini.');
}
$('auth-tab-login').onclick = () => setAuthMode('login');
$('auth-tab-register').onclick = () => setAuthMode('register');
$('auth-form').addEventListener('submit', handleAuthSubmit);
$('btn-logout').onclick = logout;
$('btn-sync').onclick = () => syncAccount(true);
$('btn-sync-side').onclick = () => syncAccount(true);
window.addEventListener('online', () => queueAccountSync());


/* ---------------- Pembaruan (model AkunHub) ---------------- */
function compareVersion(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); }
  return 0;
}
function renderUpdate() {
  const u = state.update;
  const btn = $('btn-update');
  const bar = $('update-bar');
  const prog = $('update-progress');
  btn.classList.toggle('has-update', u.phase === 'available' || u.phase === 'downloaded');
  if (u.phase === 'checking') {
    btn.textContent = '⟳ Mengecek pembaruan…';
    bar.classList.remove('hidden');
    $('update-status-text').textContent = 'Mengecek pembaruan ke GitHub…';
    prog.classList.add('hidden');
  } else if (u.phase === 'available') {
    btn.textContent = '⬇ Update v' + u.version;
    bar.classList.remove('hidden');
    $('update-status-text').textContent = 'Pembaruan v' + u.version + ' tersedia. Tekan tombol Update untuk mengunduhnya. Data alamat & emailmu tidak tersentuh.';
    prog.classList.add('hidden');
  } else if (u.phase === 'downloading') {
    btn.textContent = '⬇ Mengunduh ' + u.percent + '%';
    bar.classList.remove('hidden');
    $('update-status-text').textContent = 'Mengunduh pembaruan v' + (u.version || '') + '… ' + u.percent + '%';
    prog.classList.remove('hidden');
    $('update-progress-fill').style.width = u.percent + '%';
  } else if (u.phase === 'downloaded') {
    btn.textContent = PLATFORM === 'android' ? '⬆ Pasang v' + u.version : '↻ Restart & Install v' + u.version;
    bar.classList.remove('hidden');
    $('update-status-text').textContent = PLATFORM === 'android'
      ? 'Pembaruan v' + u.version + ' selesai diunduh. Tekan Pasang untuk memasangnya.'
      : 'Pembaruan v' + u.version + ' selesai diunduh. Tekan Restart & Install untuk memasangnya.';
    prog.classList.add('hidden');
  } else {
    btn.textContent = '⟳ Cek Pembaruan · v' + APP_VERSION;
    bar.classList.add('hidden');
  }
}
function onUpdateStatus(s) {
  /* s: {state, version, percent, message, manual} */
  const u = state.update;
  if (s.state === 'checking') {
    if (s.manual) { u.phase = 'checking'; renderUpdate(); }
  } else if (s.state === 'available') {
    u.phase = 'available'; u.version = s.version; renderUpdate();
  } else if (s.state === 'downloading') {
    u.phase = 'downloading'; u.percent = Math.round(s.percent || 0);
    if (s.version) u.version = s.version;
    renderUpdate();
  } else if (s.state === 'downloaded') {
    u.phase = 'downloaded'; if (s.version) u.version = s.version; u.percent = 100;
    renderUpdate();
  } else if (s.state === 'up-to-date') {
    u.phase = 'idle'; renderUpdate();
    if (s.manual) toast('Sudah versi terbaru (v' + APP_VERSION + ').', 'ok');
  } else if (s.state === 'error') {
    u.phase = 'idle'; renderUpdate();
    if (s.manual) toast(s.message || 'Gagal mengecek pembaruan. Rilis mungkin belum diterbitkan di GitHub.', 'err');
  }
}
window.__tmUpdateStatus = (json) => {
  try { onUpdateStatus(typeof json === 'string' ? JSON.parse(json) : json); } catch (e) { /* abaikan */ }
};
let updateManual = false;
async function checkUpdate(manual) {
  updateManual = !!manual;
  if (PLATFORM === 'pc' && Bridge && Bridge.checkUpdate) {
    if (manual) onUpdateStatus({ state: 'checking', manual: true });
    try {
      const r = await Bridge.checkUpdate(manual);
      if (r && r.state) onUpdateStatus(Object.assign({}, r, { manual }));
    } catch (e) { onUpdateStatus({ state: 'error', manual, message: 'Gagal mengecek pembaruan: ' + e.message }); }
    return;
  }
  /* Android / web: cek GitHub Releases langsung */
  if (manual) onUpdateStatus({ state: 'checking', manual: true });
  try {
    const res = await nativeRequest('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest',
      'GET', { Accept: 'application/vnd.github+json', 'User-Agent': 'TempMail/' + APP_VERSION }, '');
    if (res.status === 404) {
      onUpdateStatus({ state: 'error', manual, message: 'Belum ada rilis Temp Mail di GitHub, jadi belum ada pembaruan yang bisa diunduh.' });
      return;
    }
    if (res.status < 200 || res.status >= 300) throw new Error('GitHub menjawab ' + res.status);
    const rel = JSON.parse(res.text != null ? res.text : new TextDecoder().decode(base64ToBytes(res.base64)));
    const version = String(rel.tag_name || '').replace(/^v/, '');
    if (!version || compareVersion(version, APP_VERSION) <= 0) {
      onUpdateStatus({ state: 'up-to-date', manual });
      return;
    }
    const asset = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
    state.update.asset = asset ? { url: asset.browser_download_url, name: asset.name } : null;
    onUpdateStatus({ state: 'available', version, manual });
  } catch (e) {
    onUpdateStatus({ state: 'error', manual, message: 'Gagal mengecek pembaruan: ' + e.message });
  }
}
async function startUpdateDownload() {
  const u = state.update;
  if (PLATFORM === 'pc' && Bridge && Bridge.downloadUpdate) {
    u.phase = 'downloading'; u.percent = 0; renderUpdate();
    try {
      const r = await Bridge.downloadUpdate();
      if (r && r.ok === false) onUpdateStatus({ state: 'error', manual: true, message: r.error || 'Unduhan pembaruan gagal.' });
    } catch (e) { onUpdateStatus({ state: 'error', manual: true, message: 'Unduhan pembaruan gagal: ' + e.message }); }
    return;
  }
  if (PLATFORM === 'android' && Bridge && Bridge.downloadUpdate && u.asset) {
    u.phase = 'downloading'; u.percent = 0; renderUpdate();
    Bridge.downloadUpdate(u.asset.url, u.asset.name);
    return;
  }
  if (u.asset) { bridgeOpen(u.asset.url); toast('Unduhan dibuka di browser. Pasang file-nya setelah selesai.'); }
  else toast('File pembaruan untuk perangkat ini belum ada di rilis GitHub.', 'err');
}
async function installUpdate() {
  if (Bridge && Bridge.installUpdate) {
    const r = await Bridge.installUpdate();
    if (r && r.ok === false) toast(r.error || 'Gagal memasang pembaruan.', 'err');
  }
}

/* ---------------- Navigasi HP & peristiwa ---------------- */
function setMobileView(view) {
  document.body.classList.remove('reader-open');
  document.body.setAttribute('data-view', view);
  document.querySelectorAll('.bn-btn').forEach((b) =>
    b.classList.toggle('active', b.getAttribute('data-view') === view));
}
document.querySelectorAll('.bn-btn').forEach((b) => b.onclick = () => {
  const view = b.getAttribute('data-view');
  if (view === 'new') { openNewInbox(); return; }
  setMobileView(view);
});
$('btn-reader-back').onclick = () => document.body.classList.remove('reader-open');
$('btn-copy-address').onclick = async () => {
  const inbox = activeInbox(); if (!inbox) return;
  await bridgeCopy(inbox.address);
  toast('Alamat ' + inbox.address + ' tersalin.', 'ok');
};

/* Kirim email tes ke alamat aktif lewat server akun sendiri, supaya
   user bisa membuktikan alamatnya bisa menerima tanpa daftar akun
   di mana pun. Email tesnya berjudul "Reset your password". */
async function sendTestEmail() {
  const inbox = activeInbox(); if (!inbox) return;
  const btn = $('btn-test-email');
  btn.disabled = true; btn.textContent = '✉ Mengirim tes…';
  try {
    try {
      await sbRequest('/auth/v1/signup', {
        method: 'POST', auth: false,
        body: JSON.stringify({ email: inbox.address, password: 'TesKirim!' + randomPassword() })
      }, false);
    } catch (e) { /* sudah terdaftar: lanjut ke kirim emailnya */ }
    await sbRequest('/auth/v1/recover', {
      method: 'POST', auth: false,
      body: JSON.stringify({ email: inbox.address })
    }, false);
    toast('Email tes terkirim ke ' + inbox.address + '. Tunggu beberapa detik, kotak masuk diperbarui otomatis.', 'ok');
    setTimeout(() => refreshActive(false), 8000);
    setTimeout(() => refreshActive(false), 20000);
  } catch (e) {
    toast('Gagal kirim email tes: ' + e.message, 'err');
  } finally {
    btn.disabled = !activeInbox(); btn.textContent = '✉ Kirim Email Tes';
  }
}
$('btn-refresh').onclick = () => refreshActive(true);
$('btn-test-email').onclick = () => sendTestEmail();
$('btn-check-all').onclick = () => checkAll(true);
$('btn-new-inbox').onclick = openNewInbox;
$('btn-new-folder').onclick = () => openFolderModal(null);
$('btn-backup').onclick = () => openModal('modal-backup');
$('btn-backup-close').onclick = () => closeModal('modal-backup');
$('btn-export').onclick = () => exportBackup().catch((e) => toast('Gagal ekspor: ' + e.message, 'err'));
$('btn-import').onclick = () => $('import-file').click();
$('import-file').onchange = (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; };
$('btn-about').onclick = () => openModal('modal-about');
$('btn-about-close').onclick = () => closeModal('modal-about');
$('new-provider').onchange = loadDomainOptions;
$('new-domain').onchange = updateNewPreview;
$('new-username').oninput = updateNewPreview;
$('btn-random-name').onclick = () => { $('new-username').value = randomName(); updateNewPreview(); };
$('btn-new-cancel').onclick = () => closeModal('modal-new');
$('btn-new-create').onclick = createInbox;
$('btn-folder-cancel').onclick = () => closeModal('modal-folder');
$('btn-folder-save').onclick = saveFolder;
$('folder-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveFolder(); });
$('btn-move-cancel').onclick = () => closeModal('modal-move');
$('btn-move-new-folder').onclick = async () => {
  closeModal('modal-move');
  openFolderModal(null);
  /* setelah folder tersimpan, buka lagi pilihan pindah */
  const origSave = saveFolder;
  $('btn-folder-save').onclick = async () => {
    await origSave();
    $('btn-folder-save').onclick = saveFolder;
    if (moveTargetInboxId) openMoveModal(moveTargetInboxId);
  };
};
$('btn-note-cancel').onclick = () => closeModal('modal-note');
$('btn-note-save').onclick = async () => {
  const inbox = state.inboxes.find((i) => i.id === noteTargetInboxId);
  if (!inbox) return;
  inbox.note = $('note-text').value.trim();
  await dbPut('inboxes', inbox);
  queueAccountSync();
  closeModal('modal-note');
  await loadAll(); await renderAll();
  toast(inbox.note ? 'Catatan disimpan: "' + inbox.note + '".' : 'Catatan dikosongkan.', 'ok');
};
$('am-close').onclick = () => closeModal('modal-address-menu');
$('am-open').onclick = () => { closeModal('modal-address-menu'); selectInbox(menuInboxId); };
$('am-copy').onclick = async () => {
  const inbox = state.inboxes.find((i) => i.id === menuInboxId);
  if (inbox) { await bridgeCopy(inbox.address); toast('Alamat tersalin.', 'ok'); }
  closeModal('modal-address-menu');
};
$('am-move').onclick = () => { closeModal('modal-address-menu'); openMoveModal(menuInboxId); };
$('am-note').onclick = () => { closeModal('modal-address-menu'); openNoteModal(menuInboxId); };
$('am-delete').onclick = () => { closeModal('modal-address-menu'); deleteInbox(menuInboxId); };
$('btn-delete-mail').onclick = deleteActiveMessage;
$('btn-download-eml').onclick = downloadEml;
$('search-input').oninput = renderMailList;
$('address-search').oninput = renderSidebar;
$('btn-update').onclick = () => {
  const phase = state.update.phase;
  if (phase === 'available') startUpdateDownload();
  else if (phase === 'downloaded') installUpdate();
  else if (phase !== 'downloading' && phase !== 'checking') checkUpdate(true);
};
if (Bridge && Bridge.onUpdateStatus) {
  try { Bridge.onUpdateStatus((s) => onUpdateStatus(Object.assign({}, s, { manual: updateManual }))); } catch (e) { /* abaikan */ }
}

/* Perbarui otomatis tiap 10 detik untuk alamat aktif */
let countdown = 10;
setInterval(() => {
  const auto = $('auto-refresh').checked;
  if (!auto || !activeInbox() || document.hidden) { $('refresh-countdown').textContent = ''; return; }
  countdown--;
  if (countdown <= 0) { countdown = 10; refreshActive(false); }
  $('refresh-countdown').textContent = 'cek lagi ' + countdown + ' dtk';
}, 1000);
$('auto-refresh').onchange = () => { countdown = 10; };

/* ---------------- Mulai ---------------- */
(async function init() {
  document.body.setAttribute('data-view', 'inbox');
  renderUpdate();
  renderAccount();
  await loadAll();
  await renderAll();
  setNet(null);
  if (sbSession) {
    setSyncStatus('Menyinkronkan ke akun…');
    await syncAccount(false);
    await loadAll(); await renderAll();
    if (state.inboxes.length) {
      /* keep-alive: cek semua alamat tersimpan saat aplikasi dibuka */
      checkAll(false);
    }
  } else {
    setSyncStatus('Belum masuk — sinkron berhenti');
  }
  /* sinkron berkala selama aplikasi terbuka */
  setInterval(() => { if (sbSession && !document.hidden) syncAccount(false); }, 60000);
  /* cek pembaruan diam-diam (tanpa toast/baris status bila tidak ada) */
  setTimeout(() => checkUpdate(false), 2500);
  /* cek berkala selama aplikasi terbuka: tiap 6 jam */
  setInterval(() => checkAll(false), 6 * 60 * 60 * 1000);
})();
document.querySelectorAll('[data-ext]').forEach((b) => b.onclick = () => bridgeOpen(b.getAttribute('data-ext')));

/* System tray PC (opsional, default mati) */
(function initTrayToggle() {
  const wrap = $('tray-toggle-wrap');
  if (!wrap) return;
  if (PLATFORM !== 'pc' || !Bridge || !Bridge.setTray) { wrap.classList.add('hidden'); return; }
  const box = $('tray-toggle');
  box.checked = localStorage.getItem('tm-tray') === '1';
  if (box.checked) Bridge.setTray(true);
  box.onchange = () => {
    localStorage.setItem('tm-tray', box.checked ? '1' : '0');
    Bridge.setTray(box.checked);
    toast(box.checked
      ? 'Temp Mail akan tetap berjalan di system tray saat jendela ditutup, mengecek email dan memberi notifikasi.'
      : 'System tray dimatikan. Menutup jendela akan keluar dari aplikasi.', 'ok');
  };
  if (Bridge.onTrayCheckAll) Bridge.onTrayCheckAll(() => checkAll(false));
})();
