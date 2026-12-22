package com.princedevs.universallab;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.PrintWriter;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * Universal AI Laboratory — Android shell (v1.0.3).
 *
 * v1.0.3 (Prince's phone verdict): Google sign-in opens in the phone's
 * real browser via the AndroidBridge (Google blocks sign-in inside
 * embedded app browsers), and the WebView is padded by the system window
 * insets so app content never sits under the status bar (battery /
 * network / time) or the navigation bar.
 *
 * Deliberately uses ONLY android.webkit platform APIs (no AndroidX): the
 * bundled web app is served from APK assets through shouldInterceptRequest
 * on the https://appassets.androidplatform.net origin, so ES modules,
 * localStorage and getUserMedia behave as on the web. MediaPipe and
 * Three.js ship inside the APK under assets/vendor/, so hand-tracking
 * works offline with no first-load download.
 *
 * A crash reporter records any uncaught exception to a file and shows it
 * on next launch with a Copy button, so a failure produces evidence
 * instead of a silent "has stopped".
 */
public class MainActivity extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final String ASSET_PREFIX = "/assets/";
    // Only the lab's own web address may be opened externally by the page.
    private static final String EXTERNAL_HOST = "princeemma687-blip.github.io";
    private boolean darkTheme = false;
    private WebView webView;
    private PermissionRequest pendingRequest;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installCrashReporter();
        try {
            buildWebView();
        } catch (Throwable t) {
            showFatalError(t);
            return;
        }
        showPreviousCrashIfAny();
    }

    private void installCrashReporter() {
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            try {
                StringWriter sw = new StringWriter();
                throwable.printStackTrace(new PrintWriter(sw));
                File f = new File(getFilesDir(), "crash.txt");
                try (FileOutputStream out = new FileOutputStream(f)) {
                    out.write(("Universal AI Laboratory crash\n" + sw).getBytes(StandardCharsets.UTF_8));
                }
            } catch (Throwable ignored) {
            }
            if (previous != null) previous.uncaughtException(thread, throwable);
        });
    }

    /** JS bridge: window.AndroidBridge (sign-in + theme). */
    public class AndroidBridge {
        @JavascriptInterface
        public void openExternal(String url) {
            runOnUiThread(() -> openInSystemBrowser(url));
        }

        @JavascriptInterface
        public void setTheme(boolean dark) {
            runOnUiThread(() -> applySystemBars(dark));
        }
    }

    private void openInSystemBrowser(String url) {
        try {
            Uri uri = Uri.parse(url);
            if (!"https".equals(uri.getScheme()) || !EXTERNAL_HOST.equals(uri.getHost())) return;
            Intent intent = new Intent(Intent.ACTION_VIEW, uri);
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
            startActivity(intent);
        } catch (Throwable ignored) {
            // No browser available: the in-app copy already explains sign-in.
        }
    }

    /** Status/navigation bars match the app theme; icons stay readable. */
    private void applySystemBars(boolean dark) {
        darkTheme = dark;
        Window window = getWindow();
        int barColor = dark ? Color.parseColor("#0a1830") : Color.parseColor("#f4f8fc");
        window.setStatusBarColor(barColor);
        window.setNavigationBarColor(barColor);
        View decor = window.getDecorView();
        int flags = decor.getSystemUiVisibility();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags = dark
                    ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                    : flags | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            flags = dark
                    ? flags & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
                    : flags | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        decor.setSystemUiVisibility(flags);
    }

    private void buildWebView() {
        webView = new WebView(this);
        // Pad by system insets: content sits fully below the status bar
        // and above the navigation bar on every Android version,
        // including edge-to-edge enforcement on Android 15+.
        FrameLayout root = new FrameLayout(this);
        root.addView(webView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        root.setFitsSystemWindows(true);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            int top = insets.getSystemWindowInsetTop();
            int bottom = insets.getSystemWindowInsetBottom();
            int left = insets.getSystemWindowInsetLeft();
            int right = insets.getSystemWindowInsetRight();
            view.setPadding(left, top, right, bottom);
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);
        applySystemBars(darkTheme);
        webView.addJavascriptInterface(new AndroidBridge(), "AndroidBridge");

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (url.startsWith(ORIGIN)) return false;
                // Anything outside the bundled app (sign-in pages etc.)
                // opens in the phone's real browser, never trapped here.
                openInSystemBrowser(url);
                return true;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (!url.startsWith(ORIGIN + ASSET_PREFIX)) return null;
                String path = url.substring((ORIGIN + ASSET_PREFIX).length());
                int q = path.indexOf('?');
                if (q >= 0) path = path.substring(0, q);
                if (path.isEmpty()) path = "index.html";
                try {
                    InputStream body = getAssets().open(path);
                    return new WebResourceResponse(mimeFor(path), "utf-8", body);
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not Found",
                            null, new java.io.ByteArrayInputStream(new byte[0]));
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Renderer died (memory/GPU): rebuild the WebView instead of dying with it.
                try {
                    view.destroy();
                } catch (Throwable ignored) {
                }
                buildWebView();
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean needsCamera = false;
                    boolean needsMic = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource)) needsCamera = true;
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) needsMic = true;
                    }
                    boolean cameraOk = !needsCamera
                            || checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
                    boolean micOk = !needsMic
                            || checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
                    if (cameraOk && micOk) {
                        request.grant(request.getResources());
                    } else {
                        pendingRequest = request;
                        List<String> wanted = new ArrayList<>();
                        if (!cameraOk) wanted.add(android.Manifest.permission.CAMERA);
                        if (!micOk) wanted.add(android.Manifest.permission.RECORD_AUDIO);
                        requestPermissions(wanted.toArray(new String[0]), 42);
                    }
                });
            }
        });

        webView.loadUrl(ORIGIN + ASSET_PREFIX + "index.html");
    }

    private static String mimeFor(String path) {
        String p = path.toLowerCase();
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json")) return "application/json";
        if (p.endsWith(".webmanifest")) return "application/manifest+json";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private void showPreviousCrashIfAny() {
        File f = new File(getFilesDir(), "crash.txt");
        if (!f.exists()) return;
        String text;
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[(int) Math.min(f.length(), 20000)];
            int n = in.read(buf);
            text = new String(buf, 0, Math.max(n, 0), StandardCharsets.UTF_8);
        } catch (IOException e) {
            return;
        }
        final String crashText = text;
        new AlertDialog.Builder(this)
                .setTitle("Previous crash report")
                .setMessage(crashText.length() > 1500 ? crashText.substring(0, 1500) + "\n…" : crashText)
                .setPositiveButton("Copy report", (d, w) -> {
                    ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("crash", crashText));
                    f.delete();
                })
                .setNegativeButton("Dismiss", (d, w) -> f.delete())
                .show();
    }

    private void showFatalError(Throwable t) {
        StringWriter sw = new StringWriter();
        t.printStackTrace(new PrintWriter(sw));
        TextView tv = new TextView(this);
        tv.setText("Universal AI Laboratory could not start.\n\n" + sw);
        tv.setTextIsSelectable(true);
        tv.setPadding(40, 40, 40, 40);
        setContentView(tv);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == 42 && pendingRequest != null) {
            boolean allGranted = grantResults.length > 0;
            for (int r : grantResults) {
                if (r != PackageManager.PERMISSION_GRANTED) allGranted = false;
            }
            if (allGranted) pendingRequest.grant(pendingRequest.getResources());
            else pendingRequest.deny();
            pendingRequest = null;
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
