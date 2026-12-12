package ru.halflife.calc;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashMap;

import javax.net.ssl.HttpsURLConnection;

/**
 * Обёртка WebView над веб-версией калькулятора (assets/www).
 * Мост window.AndroidHost: saveFile(имя, mime, base64), copyText(текст),
 * fetchText(адрес, id) — загрузка выгрузки IAEA (ответ в window.__hlFetchDone), print(заголовок) — печать / PDF.
 *
 * Защита (1.6): страница загружается только из файлов приложения и сама в сеть не ходит (любые другие запросы
 * получают отказ); переходы на другие адреса запрещены; ссылки открываются в браузере, только если ведут
 * на сайт IAEA. Скачивается только выгрузка IAEA — по https, с проверкой сертификата системой, без переадресации
 * на другие сайты и не больше 32 МБ. Обычный http запрещён для всего приложения (usesCleartextTraffic="false").
 */
public class MainActivity extends Activity {
    private static final int REQ_OPEN = 1;
    private static final int REQ_SAVE = 2;
    /** Единственный адрес, который скачивает приложение (тот же — в web/app.js, windows/policy.go, desktop/main.js). */
    static final String IAEA_URL = "https://www-nds.iaea.org/relnsd/v1/data?fields=ground_states&nuclides=all";
    static final String IAEA_HOST = "www-nds.iaea.org";
    private static final String APP_ROOT = "file:///android_asset/www/";
    private static final int MAX_DOWNLOAD = 32 * 1024 * 1024;

    /** Адрес на сайте IAEA по https без логина и с обычным портом. */
    static boolean iaeaUrlOk(String u) {
        if (u == null || u.length() > 2048) return false;
        try {
            URL x = new URL(u);
            return "https".equals(x.getProtocol()) && IAEA_HOST.equals(x.getHost()) && x.getUserInfo() == null
                && (x.getPort() == -1 || x.getPort() == 443);
        } catch (Exception e) {
            return false;
        }
    }

    /** Что может загружать окно: только файлы приложения и то, что создаёт сама страница (blob:, data:). */
    static boolean pageRequestOk(String u) {
        return u != null && (u.startsWith(APP_ROOT) || u.startsWith("blob:") || u.startsWith("data:"));
    }

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    private byte[] pendingData;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        // файлы приложения (file:///android_asset) доступны и так; остальная файловая система — нет
        s.setAllowFileAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setGeolocationEnabled(false);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSaveFormData(false);
        s.setTextZoom(100);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                if (url != null && url.startsWith(APP_ROOT)) return false;
                // наружу — только ссылки на сайт IAEA, в браузере; остальное (другие сайты, intent:, tel: …) не открывается
                if (iaeaUrlOk(url)) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url))); } catch (Exception ignored) { }
                }
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String u = request.getUrl() == null ? null : request.getUrl().toString();
                if (pageRequestOk(u)) return null;
                WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
                r.setStatusCodeAndReasonPhrase(403, "Forbidden");
                r.setResponseHeaders(new HashMap<String, String>());
                return r;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                request.deny(); // камера, микрофон и т. п. не нужны
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                try {
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Host(), "AndroidHost");
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(APP_ROOT + "index.html");
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQ_OPEN) {
            Uri[] result = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) result = new Uri[]{data.getData()};
            if (fileCallback != null) fileCallback.onReceiveValue(result);
            fileCallback = null;
        } else if (requestCode == REQ_SAVE) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null && pendingData != null) {
                try (OutputStream os = getContentResolver().openOutputStream(data.getData())) {
                    os.write(pendingData);
                    toast("Файл сохранён");
                } catch (Exception e) {
                    toast("Ошибка сохранения: " + e.getMessage());
                }
            }
            pendingData = null;
        }
    }

    private void toast(final String msg) {
        runOnUiThread(new Runnable() {
            public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show(); }
        });
    }

    private class Host {
        @JavascriptInterface
        public void saveFile(final String name, final String mime, final String base64) {
            pendingData = Base64.decode(base64, Base64.DEFAULT);
            runOnUiThread(new Runnable() {
                public void run() {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(mime == null || mime.isEmpty() ? "application/octet-stream" : mime);
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_SAVE);
                }
            });
        }

        @JavascriptInterface
        public void copyText(String text) {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            cm.setPrimaryClip(ClipData.newPlainText("Формулы", text));
            toast("Скопировано");
        }

        @JavascriptInterface
        public boolean isAndroid() { return true; }

        @JavascriptInterface
        public void fetchText(final String url, final String id) {
            new Thread(new Runnable() {
                public void run() {
                    boolean ok = false;
                    String text;
                    try {
                        if (!IAEA_URL.equals(url)) throw new Exception("Адрес не разрешён");
                        text = download(url);
                        ok = true;
                    } catch (Exception e) {
                        text = e.getMessage() == null ? "нет связи" : e.getMessage();
                    }
                    final String js = "window.__hlFetchDone(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(text) + ")";
                    runOnUiThread(new Runnable() {
                        public void run() { web.evaluateJavascript(js, null); }
                    });
                }
            }).start();
        }

        /** Скачивание по https: переадресация только внутри сайта IAEA (не больше трёх), ответ не больше 32 МБ. */
        private String download(String start) throws Exception {
            String u = start;
            for (int hop = 0; hop <= 3; hop++) {
                if (!iaeaUrlOk(u)) throw new Exception("Переадресация на другой сайт запрещена");
                HttpURLConnection c = (HttpURLConnection) new URL(u).openConnection();
                try {
                    if (!(c instanceof HttpsURLConnection)) throw new Exception("Нужно защищённое соединение");
                    c.setInstanceFollowRedirects(false);
                    c.setUseCaches(false);
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(90000);
                    int code = c.getResponseCode();
                    if (code >= 300 && code < 400) {
                        String loc = c.getHeaderField("Location");
                        if (loc == null) throw new Exception("HTTP " + code);
                        u = new URL(new URL(u), loc).toString();
                        continue;
                    }
                    if (code != 200) throw new Exception("HTTP " + code);
                    if (c.getContentLength() > MAX_DOWNLOAD) throw new Exception("Ответ слишком большой");
                    InputStream in = c.getInputStream();
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] b = new byte[16384];
                    int n;
                    while ((n = in.read(b)) > 0) {
                        bo.write(b, 0, n);
                        if (bo.size() > MAX_DOWNLOAD) { in.close(); throw new Exception("Ответ слишком большой"); }
                    }
                    in.close();
                    return bo.toString("UTF-8");
                } finally {
                    c.disconnect();
                }
            }
            throw new Exception("Слишком много переадресаций");
        }

        @JavascriptInterface
        public void print(final String title) {
            runOnUiThread(new Runnable() {
                public void run() {
                    String name = title == null || title.isEmpty() ? "Протокол расчёта" : title;
                    PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                    PrintDocumentAdapter ad = web.createPrintDocumentAdapter(name);
                    pm.print(name, ad, new PrintAttributes.Builder().build());
                }
            });
        }
    }
}
