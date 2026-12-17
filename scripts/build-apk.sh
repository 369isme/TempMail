#!/usr/bin/env bash
# Build TempMail APK manually (aapt2 + javac + d8 + zipalign + apksigner).
# No Gradle/Capacitor. Signing key stays the same across releases so updates
# install over the previous version and app data is preserved.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -p "require('$ROOT/package.json').version")"
TOOLCHAIN="${TOOLCHAIN:-$HOME/workspace/.toolchains}"
export JAVA_HOME="${JAVA_HOME:-$TOOLCHAIN/jdk17}"
export ANDROID_HOME="${ANDROID_HOME:-$TOOLCHAIN/android-sdk}"
export PATH="$JAVA_HOME/bin:$PATH"
BT="$ANDROID_HOME/build-tools/34.0.0"
ANDROID_JAR="$ANDROID_HOME/platforms/android-34/android.jar"
KEYSTORE="${TEMPMAIL_KEYSTORE:-$ROOT/signing/temp-mail-release.jks}"
KEY_ALIAS="${TEMPMAIL_KEY_ALIAS:-tempmail}"

if [ -z "${TEMPMAIL_KEYSTORE_PASSWORD:-}" ]; then
  if [ -f "$ROOT/signing/keystore-password.txt" ]; then
    TEMPMAIL_KEYSTORE_PASSWORD="$(cat "$ROOT/signing/keystore-password.txt")"
  else
    mkdir -p "$ROOT/signing"
    TEMPMAIL_KEYSTORE_PASSWORD="$(head -c 24 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 28)"
    printf '%s' "$TEMPMAIL_KEYSTORE_PASSWORD" > "$ROOT/signing/keystore-password.txt"
    chmod 600 "$ROOT/signing/keystore-password.txt"
    cat > "$ROOT/signing/README-LOKAL.txt" <<'EOF'
Folder ini berisi keystore penandatangan APK Temp Mail.
JANGAN di-commit ke GitHub dan JANGAN dibagikan.
Password keystore ada di keystore-password.txt di folder yang sama.
Keystore yang sama wajib dipakai untuk semua rilis berikutnya supaya
update APK bisa menimpa versi lama tanpa menghapus data aplikasi.
Untuk GitHub Actions, isi secret TEMPMAIL_KEYSTORE_BASE64 dengan hasil
base64 file .jks ini, plus TEMPMAIL_KEYSTORE_PASSWORD dan
TEMPMAIL_KEY_PASSWORD dengan password yang sama.
EOF
    chmod 600 "$ROOT/signing/README-LOKAL.txt"
  fi
fi
KEY_PASSWORD="${TEMPMAIL_KEY_PASSWORD:-$TEMPMAIL_KEYSTORE_PASSWORD}"

if [ ! -f "$KEYSTORE" ]; then
  mkdir -p "$(dirname "$KEYSTORE")"
  "$JAVA_HOME/bin/keytool" -genkeypair -v \
    -keystore "$KEYSTORE" -alias "$KEY_ALIAS" \
    -keyalg RSA -keysize 2048 -validity 10000 \
    -storepass "$TEMPMAIL_KEYSTORE_PASSWORD" -keypass "$KEY_PASSWORD" \
    -dname "CN=Temp Mail, OU=TempMail, O=369isme, C=ID"
fi

WORK="$ROOT/android/build-tmp"
rm -rf "$WORK"
mkdir -p "$WORK/compiled" "$WORK/classes" "$WORK/dex" "$ROOT/android/assets"
rm -rf "$ROOT/android/assets/www"
cp -r "$ROOT/www" "$ROOT/android/assets/www"

"$BT/aapt2" compile --dir "$ROOT/android/res" -o "$WORK/compiled/res.zip"
"$BT/aapt2" link -o "$WORK/unsigned.apk" \
  -I "$ANDROID_JAR" \
  --manifest "$ROOT/android/AndroidManifest.xml" \
  -A "$ROOT/android/assets" \
  "$WORK/compiled/res.zip"

find "$ROOT/android/src" -name '*.java' > "$WORK/sources.txt"
"$JAVA_HOME/bin/javac" -source 8 -target 8 -encoding UTF-8 \
  -classpath "$ANDROID_JAR" -d "$WORK/classes" @"$WORK/sources.txt"
"$BT/d8" --lib "$ANDROID_JAR" --min-api 26 --output "$WORK/dex" \
  $(find "$WORK/classes" -name '*.class')
cd "$WORK/dex" && zip -q "$WORK/unsigned.apk" classes.dex && cd "$ROOT"
"$BT/zipalign" -f 4 "$WORK/unsigned.apk" "$WORK/aligned.apk"
mkdir -p "$ROOT/dist"
"$BT/apksigner" sign \
  --ks "$KEYSTORE" --ks-key-alias "$KEY_ALIAS" \
  --ks-pass "pass:$TEMPMAIL_KEYSTORE_PASSWORD" \
  --key-pass "pass:$KEY_PASSWORD" \
  --out "$ROOT/dist/TempMail-$VERSION.apk" "$WORK/aligned.apk"
"$BT/apksigner" verify --verbose "$ROOT/dist/TempMail-$VERSION.apk" > "$WORK/verify.txt" && head -5 "$WORK/verify.txt"
"$BT/aapt2" dump badging "$ROOT/dist/TempMail-$VERSION.apk" > "$WORK/badging.txt" && head -5 "$WORK/badging.txt"
ls -lh "$ROOT/dist/TempMail-$VERSION.apk"
echo "APK_OK dist/TempMail-$VERSION.apk"
