package id.tempmail.app;

import android.Manifest;
import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Temp Mail untuk Android: WebView native menjalankan inti yang sama dengan PC.
 * Data (alamat, folder, arsip email) tersimpan di IndexedDB WebView aplikasi ini
 * dan tidak tersentuh pembaruan APK (keystore sama, versionCode naik).
 */
public class MainActivity extends Activity {
    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private File downloadedApk;
    private int notifId = 100;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 7);
        }
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm != null) {
            nm.createNotificationChannel(new NotificationChannel(
                    "email", "Email masuk", NotificationManager.IMPORTANCE_HIGH));
        }
        webView = new WebView(this);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        // Inti aplikasi dimuat dari file lokal; izinkan fetch HTTPS ke API email.
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " TempMailAndroid/1.0.0");
        webView.addJavascriptInterface(new Bridge(), "TempMailBridge");
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith("file:///android_asset/")) return false;
                openExternal(url);
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                fileCallback = callback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.setType("*/*");
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                try {
                    startActivityForResult(Intent.createChooser(intent, "Pilih file cadangan"), 42);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        setContentView(webView);
        webView.loadUrl("file:///android_asset/www/index.html");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == 42 && fileCallback != null) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                result = new Uri[]{data.getData()};
            }
            fileCallback.onReceiveValue(result);
            fileCallback = null;
        }
    }

    @Override
    public void onBackPressed() {
        webView.evaluateJavascript(
                "(function(){var m=document.querySelector('.modal:not(.hidden)');" +
                "if(m){m.classList.add('hidden');return 'modal';}" +
                "if(document.body.classList.contains('reader-open')){" +
                "document.body.classList.remove('reader-open');return 'reader';}return 'exit';})()",
                value -> {
                    if (value == null || value.contains("exit")) finish();
                });
    }

    private void openExternal(String url) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
        } catch (Exception e) {
            toast("Tidak ada aplikasi untuk membuka link itu.");
        }
    }

    private void toast(final String msg) {
        runOnUiThread(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    private void sendUpdateStatus(String json) {
        runOnUiThread(() -> webView.evaluateJavascript(
                "window.__tmUpdateStatus && window.__tmUpdateStatus(" +
                        org.json.JSONObject.quote(json) + ")", null));
    }

    public class Bridge {
        @JavascriptInterface
        public String getPlatform() { return "android"; }

        /**
         * Panggilan API dari native (Mail.tm tidak mendukung CORS dari WebView).
         * Hasil dikirim balik lewat window.__tmApiCallback(id, json).
         */
        @JavascriptInterface
        public void apiRequestAsync(final String id, final String method, final String url,
                                    final String headersJson, final String body) {
            new Thread(() -> {
                String result;
                try {
                    if (!url.startsWith("https://api.mail.tm/") &&
                            !url.startsWith("https://api.mail.gw/") &&
                            !url.startsWith("https://api.github.com/") &&
                            !url.startsWith("https://cwavsrbayepsydttfgpy.supabase.co/") &&
                            !url.startsWith("https://neverla.web.id/") &&
                            !url.startsWith("https://api.internal.temp-mail.io/")) {
                        throw new Exception("URL API tidak diizinkan.");
                    }
                    HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setRequestMethod(method == null ? "GET" : method);
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "TempMailAndroid/1.0.0");
                    org.json.JSONObject headers = new org.json.JSONObject(
                            headersJson == null || headersJson.isEmpty() ? "{}" : headersJson);
                    java.util.Iterator<String> keys = headers.keys();
                    while (keys.hasNext()) {
                        String k = keys.next();
                        conn.setRequestProperty(k, headers.getString(k));
                    }
                    if (body != null && !body.isEmpty()) {
                        conn.setDoOutput(true);
                        try (OutputStream out = conn.getOutputStream()) {
                            out.write(body.getBytes("UTF-8"));
                        }
                    }
                    int status = conn.getResponseCode();
                    InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
                    java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
                    if (in != null) {
                        byte[] chunk = new byte[32768];
                        int read;
                        while ((read = in.read(chunk)) != -1) buf.write(chunk, 0, read);
                        in.close();
                    }
                    byte[] data = buf.toByteArray();
                    org.json.JSONObject obj = new org.json.JSONObject();
                    obj.put("status", status);
                    obj.put("text", new String(data, "UTF-8"));
                    obj.put("base64", Base64.encodeToString(data, Base64.NO_WRAP));
                    obj.put("contentType", conn.getContentType() == null ? "" : conn.getContentType());
                    result = obj.toString();
                } catch (Exception e) {
                    final String errResult = "{\"status\":0,\"text\":\"\",\"base64\":\"\",\"contentType\":\"\"}";
                    runOnUiThread(() -> webView.evaluateJavascript(
                            "window.__tmApiCallback && window.__tmApiCallback(" +
                                    org.json.JSONObject.quote(id) + "," +
                                    org.json.JSONObject.quote(errResult) + ")", null));
                    return;
                }
                final String finalResult = result;
                runOnUiThread(() -> webView.evaluateJavascript(
                        "window.__tmApiCallback && window.__tmApiCallback(" +
                                org.json.JSONObject.quote(id) + "," +
                                org.json.JSONObject.quote(finalResult) + ")", null));
            }).start();
        }

        @JavascriptInterface
        public void copyText(String text) {
            ClipboardManager cm = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("Temp Mail", text));
        }

        @JavascriptInterface
        public void openExternal(String url) { MainActivity.this.openExternal(url); }

        @JavascriptInterface
        public void notify(String title, String body) {
            try {
                Intent intent = new Intent(MainActivity.this, MainActivity.class);
                PendingIntent pi = PendingIntent.getActivity(MainActivity.this, 0, intent,
                        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
                Notification n = new Notification.Builder(MainActivity.this, "email")
                        .setSmallIcon(android.R.drawable.ic_dialog_email)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setStyle(new Notification.BigTextStyle().bigText(body))
                        .setContentIntent(pi)
                        .setAutoCancel(true)
                        .build();
                NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (nm != null) nm.notify(notifId++, n);
            } catch (Exception ignored) { }
        }

        /** Simpan file ke folder Downloads. Mengembalikan pesan lokasi. */
        @JavascriptInterface
        public String saveFile(String name, String base64, String mime) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String safe = name.replaceAll("[\\\\/:*?\"<>|]", "_");
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safe);
                    values.put(MediaStore.Downloads.MIME_TYPE,
                            mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) return "Gagal menyimpan ke Downloads.";
                    try (OutputStream out = getContentResolver().openOutputStream(uri)) {
                        out.write(data);
                    }
                    toast("Tersimpan di Downloads/" + safe);
                    return "Downloads/" + safe;
                } else {
                    File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
                    File f = new File(dir, safe);
                    try (FileOutputStream out = new FileOutputStream(f)) { out.write(data); }
                    toast("Tersimpan: " + f.getAbsolutePath());
                    return f.getAbsolutePath();
                }
            } catch (Exception e) {
                return "Gagal menyimpan: " + e.getMessage();
            }
        }

        /** Unduh APK pembaruan dengan laporan persen ke UI. */
        @JavascriptInterface
        public void downloadUpdate(String url, String name) {
            new Thread(() -> {
                try {
                    File dir = new File(getCacheDir(), "updates");
                    if (!dir.exists()) dir.mkdirs();
                    String safe = name.replaceAll("[^A-Za-z0-9._-]", "_");
                    File out = new File(dir, safe);
                    HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                    conn.setInstanceFollowRedirects(true);
                    conn.setConnectTimeout(20000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "TempMailAndroid/1.0.0");
                    int code = conn.getResponseCode();
                    if (code < 200 || code >= 300) throw new Exception("Server menjawab " + code);
                    long total = conn.getContentLengthLong();
                    long done = 0;
                    int lastPercent = -1;
                    try (InputStream in = conn.getInputStream();
                         FileOutputStream fos = new FileOutputStream(out)) {
                        byte[] buf = new byte[65536];
                        int read;
                        while ((read = in.read(buf)) != -1) {
                            fos.write(buf, 0, read);
                            done += read;
                            if (total > 0) {
                                int percent = (int) (done * 100 / total);
                                if (percent != lastPercent) {
                                    lastPercent = percent;
                                    sendUpdateStatus("{\"state\":\"downloading\",\"percent\":" + percent + "}");
                                }
                            }
                        }
                    }
                    downloadedApk = out;
                    sendUpdateStatus("{\"state\":\"downloaded\"}");
                } catch (Exception e) {
                    sendUpdateStatus("{\"state\":\"error\",\"manual\":true,\"message\":" +
                            org.json.JSONObject.quote("Unduhan pembaruan gagal: " + e.getMessage()) + "}");
                }
            }).start();
        }

        /** Picu installer Android untuk APK yang sudah diunduh. */
        @JavascriptInterface
        public String installUpdate() {
            try {
                if (downloadedApk == null || !downloadedApk.exists()) {
                    File dir = new File(getCacheDir(), "updates");
                    File[] files = dir.listFiles((d, n) -> n.endsWith(".apk"));
                    if (files != null && files.length > 0) downloadedApk = files[0];
                }
                if (downloadedApk == null || !downloadedApk.exists()) {
                    return "File pembaruan belum terunduh.";
                }
                if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
                    toast("Izinkan Temp Mail memasang aplikasi, lalu tekan Pasang lagi.");
                    Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + getPackageName()));
                    startActivity(settings);
                    return "izin";
                }
                Uri uri = Uri.parse("content://id.tempmail.app.updateprovider/" + downloadedApk.getName());
                Intent intent = new Intent(Intent.ACTION_VIEW);
                intent.setDataAndType(uri, "application/vnd.android.package-archive");
                intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(intent);
                return "ok";
            } catch (Exception e) {
                toast("Gagal membuka installer: " + e.getMessage());
                return "Gagal: " + e.getMessage();
            }
        }
    }
}
