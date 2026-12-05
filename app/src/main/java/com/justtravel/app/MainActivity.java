package com.justtravel.app;

import android.app.Activity;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Presentation;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.hardware.display.DisplayManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.InputDevice;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Just Travel's Android shell for the AYN Thor.
 *
 * The top screen (display 0) always shows the map ("role=top"). In dual-screen mode a
 * Presentation on the bottom screen hosts the travel phone and the game brain ("role=bottom"),
 * which owns all game data and saving. Without a usable second screen, one WebView runs both
 * ("role=single"). The two WebViews are separate JavaScript worlds: they only talk through
 * {@link Bridge#post}, which this class relays.
 */
public class MainActivity extends Activity {

    static final String HOST = "appassets.androidplatform.net";
    static final String PAGE = "https://" + HOST + "/assets/web/index.html";
    static final String UA = "JustTravel/0.1 (Android; personal travel-simulation game; https://github.com/MuttBear/JustTravel)";
    static final String CHANNEL = "trip";
    static final int NOTE_ID = 1;

    /** Things that should happen once per app launch survive WebView reloads here. */
    static final Set<String> INTRO_DONE = new HashSet<>();
    /** The save slot in play, so a WebView reload (screen swap) drops you straight back in. */
    static String resumeSlot = "";

    WebView web, bottomWeb;
    BottomScreen bottom;
    FrameLayout root;
    boolean dual, started;
    DisplayManager dm;
    SharedPreferences prefs;
    WebViewAssetLoader assets;
    final Handler ui = new Handler(Looper.getMainLooper());
    final ExecutorService pool = Executors.newFixedThreadPool(4);
    boolean askedNotify;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
        prefs = getSharedPreferences("justtravel", MODE_PRIVATE);
        dm = (DisplayManager) getSystemService(Context.DISPLAY_SERVICE);
        assets = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();
        WebView.setWebContentsDebuggingEnabled(true);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        web = makeWeb(this);
        root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        noFocusTint(root);
        setContentView(root);
        hideSystemUi(root);
        dm.registerDisplayListener(displayListener, ui);
        configure(true);
    }

    WebView makeWeb(Context ctx) {
        WebView w = new WebView(ctx);
        w.setBackgroundColor(Color.BLACK);
        WebSettings s = w.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setTextZoom(100);
        s.setCacheMode(WebSettings.LOAD_DEFAULT); // map tiles are cached by the WebView's HTTP cache
        w.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                WebResourceResponse r = assets.shouldInterceptRequest(u);
                if (r == null) return null;
                // ES modules (and MapLibre's module worker) need a JavaScript MIME type
                String p = u.getPath() == null ? "" : u.getPath();
                String mime = p.endsWith(".mjs") || p.endsWith(".js") ? "text/javascript"
                        : p.endsWith(".json") ? "application/json" : p.endsWith(".css") ? "text/css"
                        : p.endsWith(".html") ? "text/html" : r.getMimeType();
                return new WebResourceResponse(mime, "utf-8", r.getData());
            }
        });
        w.setWebChromeClient(new WebChromeClient());
        w.addJavascriptInterface(new Bridge(w), "Android");
        w.setFocusable(true);
        w.setFocusableInTouchMode(true);
        noFocusTint(w);
        return w;
    }

    /** Android 8+ tints the focused view while a D-pad is used. The game draws its own focus rings. */
    static void noFocusTint(View v) {
        if (Build.VERSION.SDK_INT >= 26) v.setDefaultFocusHighlightEnabled(false);
    }

    static void hideSystemUi(View v) {
        v.setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi(root);
    }

    // ---------------------------------------------------------------- second screen
    /** The Thor's bottom screen: a "presentation" display first, else any non-default display that is on. */
    Display findSecondScreen(boolean honorPref) {
        if (honorPref && !prefs.getBoolean("dual", true)) return null;
        for (Display d : dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION))
            if (d.getDisplayId() != Display.DEFAULT_DISPLAY && d.getState() != Display.STATE_OFF) return d;
        for (Display d : dm.getDisplays())
            if (d.getDisplayId() != Display.DEFAULT_DISPLAY && d.getState() != Display.STATE_OFF) return d;
        return null;
    }

    void configure(boolean first) {
        Display d = findSecondScreen(true);
        boolean want = d != null;
        boolean same = want == dual && (!want || (bottom != null && bottom.getDisplay().getDisplayId() == d.getDisplayId()));
        if (!first && same) return;
        if (bottom != null) { try { bottom.dismiss(); } catch (Exception ignored) {} bottom = null; bottomWeb = null; }
        dual = false;
        if (want) {
            try {
                bottom = new BottomScreen(this, d);
                bottom.show();
                if (!started) bottom.hide(); // created, but stays hidden while we're in the background
                dual = true;
            } catch (Exception e) { bottom = null; bottomWeb = null; }
        }
        web.loadUrl(PAGE + "?role=" + (dual ? "top" : "single"));
    }

    /** Save the brain's state before tearing WebViews down, then reconfigure. */
    final Runnable reconfigure = () -> {
        WebView b = brain();
        if (b != null) b.evaluateJavascript("window.__flush&&window.__flush()", null);
        ui.postDelayed(() -> configure(false), 200);
    };
    final DisplayManager.DisplayListener displayListener = new DisplayManager.DisplayListener() {
        // these fire several times in a row when the AYN button toggles the bottom screen
        public void onDisplayAdded(int id) { ui.removeCallbacks(reconfigure); ui.postDelayed(reconfigure, 500); }
        public void onDisplayRemoved(int id) { ui.removeCallbacks(reconfigure); ui.postDelayed(reconfigure, 500); }
        public void onDisplayChanged(int id) { ui.removeCallbacks(reconfigure); ui.postDelayed(reconfigure, 600); }
    };

    class BottomScreen extends Presentation {
        BottomScreen(Context c, Display d) { super(c, d); setCancelable(false); }

        @Override
        protected void onCreate(Bundle b) {
            super.onCreate(b);
            bottomWeb = makeWeb(getContext());
            FrameLayout box = new FrameLayout(getContext());
            box.setBackgroundColor(Color.BLACK);
            noFocusTint(box);
            box.addView(bottomWeb, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            setContentView(box);
            Window w = getWindow();
            if (w != null) {
                // immersive mode must be applied to this window too, not just the Activity's
                w.addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
                if (prefs.getBoolean("awake", false)) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                hideSystemUi(w.getDecorView());
                noFocusTint(w.getDecorView());
            }
            bottomWeb.loadUrl(PAGE + "?role=bottom");
        }

        @Override
        public void onWindowFocusChanged(boolean hasFocus) {
            super.onWindowFocusChanged(hasFocus);
            if (hasFocus && getWindow() != null) hideSystemUi(getWindow().getDecorView());
        }

        // Controller input goes to whichever screen was touched last: route both to one handler
        @Override
        public boolean dispatchKeyEvent(KeyEvent e) { return handleKey(e) || super.dispatchKeyEvent(e); }

        @Override
        public boolean dispatchGenericMotionEvent(MotionEvent e) { return handleMotion(e) || super.dispatchGenericMotionEvent(e); }
    }

    /** The WebView that owns the game data. */
    WebView brain() { return bottomWeb != null ? bottomWeb : web; }

    // The bottom screen is its own window and stays up when the app goes to the background.
    // hide()/show() (not dismiss) so it keeps its state.
    @Override
    protected void onStart() {
        super.onStart();
        started = true;
        WebView br = brain();
        if (br != null) br.evaluateJavascript("window.__resume&&window.__resume()", null);
        if (bottom != null && !bottom.isShowing()) {
            try { bottom.show(); if (bottomWeb != null) hideSystemUi(bottomWeb); }
            catch (Exception e) { configure(true); }
        }
    }

    @Override
    protected void onStop() {
        started = false;
        WebView b = brain();
        if (b != null) b.evaluateJavascript("window.__flush&&window.__flush();window.__pause&&window.__pause()", null);
        if (bottom != null && bottom.isShowing()) { try { bottom.hide(); } catch (Exception ignored) {} }
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        try { dm.unregisterDisplayListener(displayListener); } catch (Exception ignored) {}
        if (bottom != null) try { bottom.dismiss(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    // ---------------------------------------------------------------- JS helpers
    void js(final WebView w, final String code) { ui.post(() -> { if (w != null) w.evaluateJavascript(code, null); }); }

    void replyTo(WebView w, String id, JSONObject data) {
        try { data.put("id", id); } catch (Exception ignored) {}
        js(w, "window.App&&App.res(" + data.toString() + ")");
    }

    static JSONObject obj(Object... kv) {
        JSONObject o = new JSONObject();
        try { for (int i = 0; i < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (Exception ignored) {}
        return o;
    }

    // ---------------------------------------------------------------- controller
    int hatX, hatY;
    boolean sawDpadKeys; // the Thor's D-pad may arrive as keys; then hat axes are ignored

    /** Every button press, from either screen, goes to the brain's UI. */
    boolean handleKey(KeyEvent e) {
        String k = null;
        switch (e.getKeyCode()) {
            case KeyEvent.KEYCODE_DPAD_UP: k = "up"; break;
            case KeyEvent.KEYCODE_DPAD_DOWN: k = "down"; break;
            case KeyEvent.KEYCODE_DPAD_LEFT: k = "left"; break;
            case KeyEvent.KEYCODE_DPAD_RIGHT: k = "right"; break;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_BUTTON_A: k = "a"; break;
            case KeyEvent.KEYCODE_BUTTON_B: k = "b"; break;
            case KeyEvent.KEYCODE_BACK:
            case KeyEvent.KEYCODE_ESCAPE: k = "back"; break;
            case KeyEvent.KEYCODE_BUTTON_X: k = "x"; break;
            case KeyEvent.KEYCODE_BUTTON_Y: k = "y"; break;
            case KeyEvent.KEYCODE_BUTTON_L1:
            case KeyEvent.KEYCODE_BUTTON_L2: k = "l1"; break;
            case KeyEvent.KEYCODE_BUTTON_R1:
            case KeyEvent.KEYCODE_BUTTON_R2: k = "r1"; break;
            case KeyEvent.KEYCODE_BUTTON_START:
            case KeyEvent.KEYCODE_MENU: k = "start"; break;
            case KeyEvent.KEYCODE_BUTTON_SELECT: k = "select"; break;
            case KeyEvent.KEYCODE_BUTTON_THUMBL:
            case KeyEvent.KEYCODE_BUTTON_THUMBR: k = "follow"; break;
        }
        if (k == null) return false;
        if (e.getKeyCode() >= KeyEvent.KEYCODE_DPAD_UP && e.getKeyCode() <= KeyEvent.KEYCODE_DPAD_RIGHT) sawDpadKeys = true;
        if (e.getAction() == KeyEvent.ACTION_DOWN) js(brain(), "window.App&&App.pad('" + k + "'," + e.getRepeatCount() + ")");
        return true;
    }

    float sx, sy, srx, sry;
    long lastStick;

    /** Analog sticks pan / zoom / rotate the map; a D-pad reported as a hat becomes D-pad presses. */
    boolean handleMotion(MotionEvent e) {
        if ((e.getSource() & InputDevice.SOURCE_JOYSTICK) != InputDevice.SOURCE_JOYSTICK || e.getAction() != MotionEvent.ACTION_MOVE) return false;
        int hx = Math.round(e.getAxisValue(MotionEvent.AXIS_HAT_X)), hy = Math.round(e.getAxisValue(MotionEvent.AXIS_HAT_Y));
        if (sawDpadKeys) { hx = hatX; hy = hatY; }
        if (hx != hatX) { if (hx != 0) js(brain(), "window.App&&App.pad('" + (hx < 0 ? "left" : "right") + "',0)"); hatX = hx; }
        if (hy != hatY) { if (hy != 0) js(brain(), "window.App&&App.pad('" + (hy < 0 ? "up" : "down") + "',0)"); hatY = hy; }
        float x = dz(e.getAxisValue(MotionEvent.AXIS_X)), y = dz(e.getAxisValue(MotionEvent.AXIS_Y));
        float rx = dz(e.getAxisValue(MotionEvent.AXIS_Z)), ry = dz(e.getAxisValue(MotionEvent.AXIS_RZ));
        long now = System.currentTimeMillis();
        boolean changed = Math.abs(x - sx) + Math.abs(y - sy) + Math.abs(rx - srx) + Math.abs(ry - sry) > 0.04;
        boolean released = (x == 0 && y == 0 && rx == 0 && ry == 0) && (sx != 0 || sy != 0 || srx != 0 || sry != 0);
        if ((changed && now - lastStick > 30) || released) {
            sx = x; sy = y; srx = rx; sry = ry; lastStick = now;
            // the map always lives in the top WebView
            js(web, "window.App&&App.stick(" + x + "," + y + "," + rx + "," + ry + ")");
        }
        return true;
    }

    static float dz(float v) { return Math.abs(v) < 0.12f ? 0 : Math.round(v * 100) / 100f; }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) { return handleKey(e) || super.dispatchKeyEvent(e); }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent e) { return handleMotion(e) || super.dispatchGenericMotionEvent(e); }

    // ---------------------------------------------------------------- notifications
    void ensureChannel() {
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm.getNotificationChannel(CHANNEL) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Trip progress", NotificationManager.IMPORTANCE_LOW);
            ch.setDescription("Where you are on your current journey");
            nm.createNotificationChannel(ch);
        }
    }

    boolean canNotify() {
        if (Build.VERSION.SDK_INT < 33) return true;
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) return true;
        if (!askedNotify && !prefs.getBoolean("askedNotify", false)) {
            askedNotify = true;
            prefs.edit().putBoolean("askedNotify", true).apply();
            requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        }
        return false;
    }

    void showNote(String title, String text, int progress) {
        if (!canNotify()) return;
        ensureChannel();
        Intent open = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        Notification.Builder nb = new Notification.Builder(this, CHANNEL)
                .setSmallIcon(R.drawable.ic_stat)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setContentIntent(pi)
                .setOnlyAlertOnce(true)
                .setOngoing(progress >= 0)
                .setAutoCancel(progress < 0);
        if (progress >= 0) nb.setProgress(100, Math.max(0, Math.min(100, progress)), false);
        ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).notify(NOTE_ID, nb.build());
    }

    // ---------------------------------------------------------------- bridge
    static void copy(InputStream in, OutputStream out) throws Exception {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }

    public class Bridge {
        final WebView self;
        Bridge(WebView w) { self = w; }

        /** Relay a message to the other screen's WebView. */
        @JavascriptInterface
        public void post(String json) {
            WebView other = self == web ? bottomWeb : web;
            if (other == null) return;
            try { js(other, "window.App&&App.msg(" + new JSONObject(json) + ")"); } catch (Exception ignored) {}
        }

        /** HTTP GET for the map/routing/timetable services, with an identifying User-Agent (their usage policies ask for one). */
        @JavascriptInterface
        public void http(String id, String url, String headersJson) {
            pool.execute(() -> {
                HttpURLConnection con = null;
                try {
                    con = (HttpURLConnection) new URL(url).openConnection();
                    con.setConnectTimeout(12000);
                    con.setReadTimeout(25000);
                    con.setRequestProperty("User-Agent", UA);
                    con.setRequestProperty("Accept", "application/json");
                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject h = new JSONObject(headersJson);
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) { String k = it.next(); con.setRequestProperty(k, h.getString(k)); }
                    }
                    int code = con.getResponseCode();
                    InputStream in = code >= 400 ? con.getErrorStream() : con.getInputStream();
                    String body = "";
                    if (in != null) {
                        ByteArrayOutputStream bo = new ByteArrayOutputStream();
                        copy(in, bo);
                        in.close();
                        body = bo.toString("UTF-8");
                    }
                    replyTo(self, id, obj("ok", code < 400, "status", code, "body", body));
                } catch (Exception e) {
                    replyTo(self, id, obj("ok", false, "status", 0, "body", "", "error", e.toString()));
                } finally { if (con != null) con.disconnect(); }
            });
        }

        @JavascriptInterface
        public String load() {
            File f = new File(getFilesDir(), "save.json");
            if (!f.exists()) return "";
            try (FileInputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                copy(in, bo);
                return bo.toString("UTF-8");
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public void save(String json) {
            synchronized (MainActivity.this) {
                try {
                    File tmp = new File(getFilesDir(), "save.json.tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(json.getBytes(StandardCharsets.UTF_8)); }
                    if (!tmp.renameTo(new File(getFilesDir(), "save.json"))) tmp.delete();
                } catch (Exception ignored) {}
            }
        }

        // Save slots: files save-<name>.json ("1", "2", "3", "settings")
        File slotFile(String name) { return new File(getFilesDir(), "save-" + name.replaceAll("[^A-Za-z0-9_-]", "") + ".json"); }

        @JavascriptInterface
        public String loadSlot(String name) {
            File f = slotFile(name);
            if (!f.exists()) return "";
            try (FileInputStream in = new FileInputStream(f)) {
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                copy(in, bo);
                return bo.toString("UTF-8");
            } catch (Exception e) { return ""; }
        }

        @JavascriptInterface
        public void saveSlot(String name, String json) {
            synchronized (MainActivity.this) {
                try {
                    File f = slotFile(name), tmp = new File(f.getPath() + ".tmp");
                    try (FileOutputStream out = new FileOutputStream(tmp)) { out.write(json.getBytes(StandardCharsets.UTF_8)); }
                    if (!tmp.renameTo(f)) tmp.delete();
                } catch (Exception ignored) {}
            }
        }

        @JavascriptInterface
        public void deleteSlot(String name) { synchronized (MainActivity.this) { slotFile(name).delete(); } }

        @JavascriptInterface
        public void setResume(String slot) { resumeSlot = slot == null ? "" : slot; }

        @JavascriptInterface
        public String getResume() { return resumeSlot; }

        /** True the first time each screen asks during this app run, so the intro plays once per launch. */
        @JavascriptInterface
        public boolean shouldIntro(String role) {
            synchronized (INTRO_DONE) { return INTRO_DONE.add("bottom".equals(role) ? "bottom" : "main"); }
        }

        /** "none" = no second screen, "on"/"off" = the dual-screen setting. */
        @JavascriptInterface
        public String dualState() {
            if (findSecondScreen(false) == null) return "none";
            return prefs.getBoolean("dual", true) ? "on" : "off";
        }

        @JavascriptInterface
        public void setDual(boolean on) {
            prefs.edit().putBoolean("dual", on).apply();
            ui.post(reconfigure);
        }

        @JavascriptInterface
        public void tripNotify(String title, String text, int progress) { ui.post(() -> { try { showNote(title, text, progress); } catch (Exception ignored) {} }); }

        @JavascriptInterface
        public void clearNotify() { ui.post(() -> ((NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancel(NOTE_ID)); }

        @JavascriptInterface
        public void keepAwake(boolean on) {
            prefs.edit().putBoolean("awake", on).apply();
            ui.post(() -> {
                for (Window w : new Window[]{getWindow(), bottom != null ? bottom.getWindow() : null}) {
                    if (w == null) continue;
                    if (on) w.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                    else w.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                }
            });
        }

        @JavascriptInterface
        public void toast(String msg) { ui.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show()); }

        @JavascriptInterface
        public void exit() { ui.post(() -> moveTaskToBack(true)); }
    }
}
