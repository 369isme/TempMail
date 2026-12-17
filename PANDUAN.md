# Panduan Temp Mail

Aplikasi Temp Mail untuk PC (Windows) dan HP (Android).
Buat alamat sekali pakai untuk daftar akun dan terima kode verifikasi,
tanpa memakai email utamamu.

## Pasang

- **PC Windows:** unduh `TempMail-Setup-1.0.0.exe`, klik dua kali, ikuti
  pemasangnya. Shortcut "Temp Mail" muncul di Desktop dan Start Menu.
- **HP Android:** unduh `TempMail-1.0.0.apk`, buka file-nya, izinkan
  "Pasang aplikasi tidak dikenal" bila diminta, lalu pasang.

## Pakai

1. Tekan **＋ Buat Alamat Baru**, pilih penyedia (Mail.tm / Mail.gw),
   nama alamat bisa acak atau ketik sendiri, lalu **Buat & Simpan**.
2. Tekan **Salin** untuk menyalin alamat, tempel di situs yang meminta email.
3. Email yang masuk tampil di Kotak Masuk. Kotak masuk alamat aktif dicek
   otomatis tiap 10 detik; tombol **⟳ Perbarui Kotak Masuk** untuk cek manual.
4. **Kode verifikasi langsung tampil sebagai kode**: kartu besar di atas isi
   email + tombol **Salin Kode**, label `Kode: 483920` di daftar email, dan
   di notifikasi email baru.

## Alamat & email tidak hilang sendiri

- Setiap alamat dan setiap email yang masuk **tersimpan di aplikasi** dan
  tidak pernah dihapus sendiri. Hanya hilang kalau kamu menghapusnya sendiri
  (selalu ada konfirmasi).
- Alamat lama **masih bisa menerima email lagi** sewaktu-waktu: kata sandi
  tiap alamat tersimpan, login diperbarui otomatis, dan semua alamat dicek
  saat aplikasi dibuka. Tombol **⟳ Cek Semua** mengecek semuanya sekarang.
- Status tiap alamat jujur: "Aktif — terakhir dicek …" hanya bila login
  benar-benar berhasil; kalau gagal, alasannya ditampilkan.
- Email yang sudah masuk tetap bisa dibaca **offline**, walau server
  penyedia menghapusnya.
- Catatan jujur: server gratis Mail.tm/Mail.gw bisa menghapus akun yang
  sangat lama tidak pernah dicek sama sekali. Karena itu aplikasi mengecek
  semua alamatmu berkala, dan arsip lokalmu tetap aman. Jangan pakai alamat
  ini untuk akun penting (bank, email utama). Alamat ini hanya bisa
  **menerima**, tidak bisa mengirim.

## Folder

Kelompokkan alamat sesuai kegunaannya:

1. Tekan **▤ Buat Folder Baru**, beri nama bebas (mis. **X**, **Facebook**,
   **Game**) dan pilih warna.
2. Pada alamat, tekan menu **⋮ → Pindahkan ke Folder…**, pilih foldernya.
3. Menu **⋮ → Ubah Catatan…** untuk mencatat "dipakai login X" dan sejenisnya.
4. Folder bisa diganti nama dan dihapus. Menghapus folder **tidak**
   menghapus alamat di dalamnya — alamat pindah ke "Tanpa Folder".

## Hapus pesan

Isi pesan boleh dihapus per email: ikon **🗑** di daftar email, atau tombol
**Hapus email ini** saat membaca. Selalu ada konfirmasi berisi judul dan
pengirimnya. Penghapusan menghapus arsip di aplikasi dan mencoba menghapus
di server; kalau server gagal, kamu diberi tahu apa adanya. Alamat emailnya
sendiri tidak ikut terhapus.

## Cadangan (pindah PC ↔ HP)

Tombol **⛁ Cadangan → Ekspor Cadangan** menyimpan semua alamat, folder, dan
email terarsip ke satu file `.json`. Di perangkat lain, **Impor Cadangan**
menggabungkannya tanpa menimpa data yang sudah ada.
⚠ File cadangan berisi kata sandi alamatmu — simpan di tempat aman.

## Pembaruan (update di dalam aplikasi)

Seperti AkunHub, tidak perlu bolak-balik unduh manual:

1. Tombol **⟳ Cek Pembaruan · v1.0.0** di bar atas selalu kelihatan.
   Aplikasi juga mengecek diam-diam saat dibuka.
2. Kalau ada versi baru, tombol berubah jadi **⬇ Update vX.Y.Z**.
   Tekan, unduhan berjalan dengan persen kelihatan.
3. Selesai, tombol jadi **↻ Restart & Install** (PC) atau **Pasang** (HP).
   Tekan sekali, versi baru terpasang.
4. Data alamat, folder, dan email tersimpan **tidak tersentuh** pembaruan.
   Kalau sudah versi terbaru, cukup ada pemberitahuan singkat.

Di HP, pertama kali memasang pembaruan Android mungkin meminta izin
"Pasang aplikasi tidak dikenal" untuk Temp Mail — izinkan, lalu tekan
**Pasang** lagi.

## Di latar belakang

- **PC:** aktifkan **Jalankan di latar (tray)** di sidebar bila mau aplikasi
  tetap mengecek email + memberi notifikasi saat jendela ditutup
  (default mati). Menu tray: Buka Temp Mail, Cek Semua Alamat, Keluar.
- **HP:** demi baterai, tidak ada layanan latar yang berjalan terus.
  Email dicek saat aplikasi dibuka dan selama aplikasi berjalan,
  dengan notifikasi untuk email/kode baru.
