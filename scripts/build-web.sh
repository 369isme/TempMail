#!/usr/bin/env bash
# Salin inti aplikasi www/ -> web/ untuk GitHub Pages (alamat web publik).
# Jalankan ulang setiap kali www/ berubah, lalu commit folder web/.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/web"
cp "$ROOT/www/index.html" "$ROOT/www/app.js" "$ROOT/www/app.css" "$ROOT/www/icon.png" "$ROOT/web/"
touch "$ROOT/web/.nojekyll"
ls -lh "$ROOT/web"
echo "WEB_OK — terbitkan folder web/ ke GitHub Pages (branch main, folder /web atau root repo web khusus)."
