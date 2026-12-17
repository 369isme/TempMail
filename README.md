# Temp Mail

Email addresses for Windows and Android — built to **keep** your
addresses and mail, not throw them away.

Temp Mail creates temporary email addresses (via the free
[Mail.tm](https://mail.tm) and [Mail.gw](https://mail.gw) services) for sign-ups
and verification codes, without using your real inbox.

## What makes it different

- **Nothing deletes itself.** Every address you create and every message that
  arrives is archived locally in the app (IndexedDB). Addresses and mail are
  only removed when you explicitly delete them, with a confirmation first.
  Even if the provider later removes the server-side account, your archived
  mail stays readable offline.
- **Addresses keep receiving.** Your password for each address is stored, the
  token is refreshed automatically, and the app checks every saved address
  when it opens (plus a "Cek Semua" / check-all button), so an address you
  made weeks ago can receive mail again whenever you reopen the app.
- **Folders with your own names.** Group addresses by purpose — for example a
  folder named `X` for addresses you used to log in to X — with colors,
  rename, and a per-address note ("used for login X"). Deleting a folder
  never deletes the addresses inside it.
- **Verification codes up front.** Codes are detected in the subject and body
  and shown as a big code card with one-tap copy, as a `Kode: 483920` tag in
  the message list, and directly in the new-mail notification.
- **Delete message, per message.** Each message has a delete action (list and
  reader) that removes the local archive and tries the server too.
- **Backup export/import.** Move all addresses, folders, and archived mail
  between PC and phone with one JSON file (it contains passwords — keep it
  private).
- **In-app updates, AkunHub style.** A "Cek Pembaruan · vX.Y.Z" button in the
  top bar checks GitHub Releases, turns into "Update vX.Y.Z", downloads with a
  visible percentage, then "Restart & Install" (Windows, via
  electron-updater) or "Pasang" (Android installer). App data is never
  touched by an update.

The UI is in Bahasa Indonesia. The app is receive-only (temporary addresses
cannot send mail) and should not be used for important accounts such as
banking, because the free provider may eventually drop long-inactive
server-side accounts — your local archive is the safety net.

## Downloads

- Windows: `TempMail-Setup-<version>.exe` from
  [GitHub Releases](https://github.com/369isme/TempMail/releases)
- Android: `TempMail-<version>.apk` from the same release

## How releases work

Pushing a tag `v*` runs `.github/workflows/build-release.yml`:

1. **Windows job** (`windows-latest`) builds the NSIS installer with
   electron-builder and publishes `TempMail-Setup-<version>.exe`,
   its `.blockmap`, and `latest.yml` to the GitHub Release. Those three files
   are what electron-updater needs for in-app updates.
2. **Android job** (`ubuntu-latest`) builds the APK manually
   (aapt2 + javac + d8 + zipalign + apksigner, no Gradle), signs it with the
   release keystore from the `TEMPMAIL_KEYSTORE_BASE64` secret (plus
   `TEMPMAIL_KEYSTORE_PASSWORD` / `TEMPMAIL_KEY_PASSWORD`), and uploads
   `TempMail-<version>.apk` to the same release.

The same keystore must be used for every Android release and `versionCode`
must increase, so updates install over the previous version and keep app
data. The keystore itself is never committed to this repository.

## Building locally

```bash
# Windows installer (Linux/macOS/Windows; custom NSIS script, no Wine needed)
./scripts/build-pc.sh

# Android APK (needs JDK 17 + Android SDK build-tools 34 / platform 34)
./scripts/build-apk.sh
```

## Tech

- One shared core (`www/`, vanilla JS, no framework) for both platforms.
- Windows: Electron shell with a native bridge (the Mail.tm API has no CORS,
  so requests go through the main process), optional system-tray mode.
- Android: native Java WebView shell with a JavaScript bridge, manual APK
  build, in-app update download + installer intent.
- Storage: IndexedDB (addresses, folders, full message archive, cached
  attachments). No Temp Mail account, no tracking.

Email service by [Mail.tm](https://mail.tm) and [Mail.gw](https://mail.gw).
