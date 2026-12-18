'use strict';
/* Verifikasi statis Temp Mail: file wajib, sintaks JS, aturan hapus,
   konfigurasi update, dan artefak build bila ada. */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const root = path.join(__dirname, '..');
let pass = 0, fail = 0;
function check(name, ok, extra) {
  console.log((ok ? 'OK   ' : 'FAIL ') + name + (extra ? ' — ' + extra : ''));
  if (ok) pass++; else fail++;
}
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));

for (const f of ['www/index.html', 'www/app.js', 'www/app.css', 'www/icon.png',
  'main.js', 'preload.js', 'package.json', 'build/icon.ico', 'build/icon.png',
  'build/installer.nsi', 'android/AndroidManifest.xml',
  'android/src/id/tempmail/app/MainActivity.java',
  'android/src/id/tempmail/app/UpdateProvider.java',
  '.github/workflows/build-release.yml', 'README.md', 'PANDUAN.md']) {
  check('file ' + f, exists(f));
}
for (const f of ['www/app.js', 'main.js', 'preload.js']) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)]); check('node --check ' + f, true); }
  catch (e) { check('node --check ' + f, false); }
}
const app = read('www/app.js');
const main = read('main.js');
const pkg = JSON.parse(read('package.json'));

/* Aturan hapus: dbDel hanya di jalur manual (folder/alamat/pesan) +
   migrasi id UUID / penggabungan folder se-nama (data tidak hilang). */
const deletions = (app.match(/dbDel\(/g) || []).length;
check('jalur penghapusan lokal terbatas & manual', deletions <= 18, deletions + ' panggilan dbDel (definisi + manual + migrasi id)');
check('tidak ada auto-cleanup/timer hapus', !/setInterval\([^)]*delet/i.test(app));
check('impor cadangan menggabungkan (tidak menimpa)', app.includes('Data lama tidak ditimpa'));
check('hapus pesan per email di daftar', app.includes('data-delete-mail'));
check('kode verifikasi: kartu + label daftar + notifikasi',
  app.includes('Kode Verifikasi') && app.includes("tag code") && app.includes('Kode verifikasi: '));
check('folder nama bebas + warna + pindah + catatan',
  app.includes('openFolderModal') && app.includes('openMoveModal') && app.includes('openNoteModal'));
check('keep-alive cek semua + jeda sopan', app.includes('checkAll(false)') && app.includes('1200'));
check('token refresh 401', app.includes('e.status === 401'));
check('update model AkunHub di renderer',
  app.includes('Cek Pembaruan · v') && app.includes('Restart & Install') && app.includes('369isme/TempMail'));
check('electron-updater + app-update.yml (bukan package.json build)',
  main.includes("require('electron-updater')") && main.includes('app-update.yml') && main.includes('autoDownload = false'));
check('publish github 369isme/TempMail',
  pkg.build.publish.provider === 'github' && pkg.build.publish.owner === '369isme' &&
  pkg.build.publish.repo === 'TempMail' && pkg.build.publish.releaseType === 'release');
check('artifactName installer berversi', pkg.build.win.artifactName === 'TempMail-Setup-${version}.${ext}');
check('versi konsisten 1.1.1', pkg.version === '1.1.1' && app.includes("APP_VERSION = '1.1.1'") && main.includes("APP_VERSION = '1.1.1'"));

const manifest = read('android/AndroidManifest.xml');
check('manifest: package/versionCode/izin update',
  manifest.includes('package="id.tempmail.app"') && manifest.includes('android:versionCode="12"') &&
  manifest.includes('REQUEST_INSTALL_PACKAGES') && manifest.includes('POST_NOTIFICATIONS'));

check('login akun email+password (Supabase Auth REST)',
  app.includes('/auth/v1/signup') && app.includes('grant_type=password') &&
  app.includes('grant_type=refresh_token') && app.includes('auth-gate') && app.includes('Keluar'));
check('sinkron akun: pull/push/upsert + antrean hapus + status jujur',
  app.includes('/rest/v1/') && app.includes('resolution=merge-duplicates') &&
  app.includes('tm-sb-pending-deletes') && app.includes('Tersinkron') && app.includes('Gagal sinkron'));
check('id UUID untuk sinkron + migrasi id lama',
  app.includes('crypto.randomUUID') && app.includes('migrateLocalIds'));
check('web fallback proxy CORS jujur',
  app.includes('functions/v1/mail-proxy') && app.includes('api.codetabs.com') && app.includes('api.allorigins.win'));
const indexHtml = read('www/index.html');
check('CSP mengizinkan Supabase + proxy', indexHtml.includes('cwavsrbayepsydttfgpy.supabase.co'));
check('bridge PC+HP mengizinkan Supabase (login/sinkron)',
  read('main.js').includes('cwavsrbayepsydttfgpy\\.supabase\\.co') &&
  read('android/src/id/tempmail/app/MainActivity.java').includes('cwavsrbayepsydttfgpy.supabase.co'));
check('tidak ada kata terlarang di www',
  !/email sementara|disposable/i.test(app + indexHtml + read('www/app.css')));
check('build web statis ada & sama dengan www',
  exists('web/index.html') && exists('web/app.js') && exists('scripts/build-web.sh') &&
  read('web/app.js') === app && read('web/index.html') === indexHtml);

const gitignore = read('.gitignore');
check('keystore tidak di-commit', gitignore.includes('signing/') && gitignore.includes('*.jks'));

/* Artefak build (bila sudah dibangun) */
const dist = path.join(root, 'dist');
if (fs.existsSync(dist)) {
  for (const f of fs.readdirSync(dist)) {
    const full = path.join(dist, f);
    if (fs.statSync(full).isFile()) {
      console.log('INFO dist/' + f + ' ' + (fs.statSync(full).size / 1048576).toFixed(2) + ' MB');
    }
  }
  const exe = path.join(dist, 'TempMail-Setup-1.0.0.exe');
  if (fs.existsSync(exe)) {
    const head = fs.readFileSync(exe).subarray(0, 2).toString('latin1');
    check('installer adalah PE Windows (MZ)', head === 'MZ');
  }
  check('latest.yml ada (untuk electron-updater)', exists('dist/latest.yml'));
  check('blockmap ada', fs.readdirSync(dist).some((f) => f.endsWith('.blockmap')));
  check('APK ada', exists('dist/TempMail-1.0.0.apk'));
}
console.log('\n' + pass + ' OK, ' + fail + ' FAIL');
process.exit(fail ? 1 : 0);
