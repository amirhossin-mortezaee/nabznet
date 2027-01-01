package ir.nabznet.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/**
 * JS bridge exposed to the bundled web app as window.NabzAndroid.
 *
 * All sampling and accounting lives in {@link UsageMonitorService} so it keeps
 * running in the background even when the Activity is destroyed. This class
 * only forwards commands and returns JSON snapshots from SharedPreferences and
 * the service's volatile snapshot fields.
 */
public class LiveTrafficNotifier {

    private final Context context;

    public LiveTrafficNotifier(Context context) {
        this.context = context.getApplicationContext();
    }

    private SharedPreferences prefs() {
        return context.getSharedPreferences(UsageMonitorService.PREFS, Context.MODE_PRIVATE);
    }

    public boolean hasPermission() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    public void start() {
        try {
            Intent i = new Intent(context, UsageMonitorService.class);
            if (Build.VERSION.SDK_INT >= 26) {
                context.startForegroundService(i);
            } else {
                context.startService(i);
            }
        } catch (Exception ignored) {
            // Foreground service start may be restricted; never crash the app.
        }
    }

    public void stop() {
        // Intentionally a no-op. Usage monitoring must keep running in the
        // background even when the Activity is destroyed or the UI asks to stop.
    }

    @JavascriptInterface
    public boolean hasUsageAccess() {
        return UsageMonitorService.hasUsageAccess(context);
    }

    @JavascriptInterface
    public boolean openUsageAccessSettings() {
        try {
            Intent withPackage = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            withPackage.setData(Uri.parse("package:" + context.getPackageName()));
            withPackage.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                context.startActivity(withPackage);
                return true;
            } catch (Exception ignored) {
                // Some vendors do not accept the package data URI; retry without it.
            }
            Intent plain = new Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS);
            plain.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                context.startActivity(plain);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        } catch (Exception e) {
            return false;
        }
    }

    // ---------------------------------------------------------------------
    // JS interface
    // ---------------------------------------------------------------------

    @JavascriptInterface
    public String getTrafficStats() {
        try {
            boolean running = UsageMonitorService.running;
            long rxSpeed = 0L;
            long txSpeed = 0L;
            long rxBytes = 0L;
            long txBytes = 0L;
            long sessionBytes = 0L;
            if (running) {
                rxSpeed = UsageMonitorService.rxSpeed;
                txSpeed = UsageMonitorService.txSpeed;
                rxBytes = UsageMonitorService.rxBytes;
                txBytes = UsageMonitorService.txBytes;
                sessionBytes = UsageMonitorService.sessionBytes;
            }

            long todayBytes;
            UsageMonitorService.ContextSnapshot snap;
            synchronized (UsageMonitorService.LOCK) {
                SharedPreferences p = prefs();
                todayBytes = readTodayBytesLocked(p);
                snap = UsageMonitorService.snapshotPackageContext();
                if (snap == null) {
                    snap = readContextFromPrefsLocked(p);
                }
            }

            String packageName = "";
            long packageRemainingBytes = -1L;
            boolean meteredOnly = true;
            if (snap != null) {
                if (snap.name != null && !snap.name.isEmpty()) {
                    packageName = snap.name;
                } else if (snap.packageId != null) {
                    packageName = snap.packageId;
                }
                packageRemainingBytes = snap.remainingBytes();
                meteredOnly = snap.meteredOnly;
            }

            JSONObject obj = new JSONObject();
            obj.put("rxSpeed", rxSpeed);
            obj.put("txSpeed", txSpeed);
            obj.put("rxBytes", rxBytes);
            obj.put("txBytes", txBytes);
            obj.put("sessionBytes", sessionBytes);
            obj.put("running", running);
            obj.put("todayBytes", todayBytes);
            obj.put("packageName", packageName);
            obj.put("packageRemainingBytes", packageRemainingBytes);
            obj.put("meteredOnly", meteredOnly);
            obj.put("usageAccess", UsageMonitorService.hasUsageAccess(context));
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String getPendingUsage() {
        try {
            JSONObject result = new JSONObject();
            synchronized (UsageMonitorService.LOCK) {
                SharedPreferences p = prefs();
                JSONArray buckets;
                try {
                    buckets = new JSONArray(p.getString(UsageMonitorService.KEY_BUCKETS, "[]"));
                } catch (Exception e) {
                    buckets = new JSONArray();
                }
                JSONObject acked;
                try {
                    acked = new JSONObject(p.getString(UsageMonitorService.KEY_ACKED, "{}"));
                } catch (Exception e) {
                    acked = new JSONObject();
                }

                JSONArray out = new JSONArray();
                for (int i = 0; i < buckets.length(); i++) {
                    JSONObject b = buckets.optJSONObject(i);
                    if (b == null) continue;
                    String key = b.optString("key", "");
                    long bytes = b.optLong("bytes", 0L);
                    long ackedBytes = acked.optLong(key, 0L);
                    if (bytes > ackedBytes) {
                        JSONObject o = new JSONObject();
                        o.put("key", key);
                        o.put("date", b.optString("date", ""));
                        o.put("packageId", b.optString("packageId", ""));
                        o.put("appPackage", b.optString("appPackage", ""));
                        o.put("appName", b.optString("appName", ""));
                        o.put("bytes", bytes);
                        out.put(o);
                    }
                }
                JSONObject appUsage;
                try {
                    appUsage = new JSONObject(p.getString(UsageMonitorService.KEY_APP_USAGE, "{}"));
                } catch (Exception e) {
                    appUsage = new JSONObject();
                }
                Map<String, String> labels = UsageMonitorService.snapshotAppLabels();
                JSONArray apps = new JSONArray();
                Iterator<String> appKeys = appUsage.keys();
                while (appKeys.hasNext()) {
                    String appPkg = appKeys.next();
                    if (appPkg == null || appPkg.isEmpty()) continue;
                    long appBytes = appUsage.optLong(appPkg, 0L);
                    if (appBytes <= 0L) continue;
                    String appName = labels.get(appPkg);
                    if (appName == null || appName.isEmpty()) {
                        appName = appPkg;
                    }
                    JSONObject appObj = new JSONObject();
                    appObj.put("appPackage", appPkg);
                    appObj.put("appName", appName);
                    appObj.put("bytes", appBytes);
                    apps.put(appObj);
                }
                result.put("todayBytes", readTodayBytesLocked(p));
                result.put("buckets", out);
                result.put("apps", apps);
            }
            return result.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String ackUsage(String keysJson) {
        try {
            JSONArray keys = new JSONArray(keysJson != null ? keysJson : "[]");
            synchronized (UsageMonitorService.LOCK) {
                SharedPreferences p = prefs();
                JSONArray buckets;
                try {
                    buckets = new JSONArray(p.getString(UsageMonitorService.KEY_BUCKETS, "[]"));
                } catch (Exception e) {
                    buckets = new JSONArray();
                }
                Map<String, Long> currentBytes = new HashMap<>();
                for (int i = 0; i < buckets.length(); i++) {
                    JSONObject b = buckets.optJSONObject(i);
                    if (b == null) continue;
                    String key = b.optString("key", "");
                    if (!key.isEmpty()) {
                        currentBytes.put(key, b.optLong("bytes", 0L));
                    }
                }
                JSONObject acked;
                try {
                    acked = new JSONObject(p.getString(UsageMonitorService.KEY_ACKED, "{}"));
                } catch (Exception e) {
                    acked = new JSONObject();
                }
                boolean changed = false;
                for (int i = 0; i < keys.length(); i++) {
                    String key = keys.optString(i, null);
                    if (key == null || key.isEmpty()) continue;
                    Long bytes = currentBytes.get(key);
                    if (bytes != null) {
                        acked.put(key, bytes.longValue());
                        changed = true;
                    }
                }
                if (changed) {
                    p.edit().putString(UsageMonitorService.KEY_ACKED, acked.toString()).commit();
                }
            }
            return "{\"ok\":true}";
        } catch (Exception e) {
            return "{}";
        }
    }

    @JavascriptInterface
    public String setPackageContext(String json) {
        try {
            JSONObject input = new JSONObject(json != null ? json : "{}");
            synchronized (UsageMonitorService.LOCK) {
                SharedPreferences p = prefs();
                UsageMonitorService.ContextSnapshot prev = UsageMonitorService.snapshotPackageContext();
                if (prev == null) {
                    prev = readContextFromPrefsLocked(p);
                }
                String packageId = prev != null ? prev.packageId : "";
                String name = prev != null ? prev.name : "";
                long totalBytes = prev != null ? prev.totalBytes : 0L;
                long usedBytes = prev != null ? prev.usedBytes : 0L;
                boolean meteredOnly = prev != null ? prev.meteredOnly : true;

                if (input.has("packageId") && !input.isNull("packageId")) {
                    packageId = input.optString("packageId", packageId);
                }
                if (input.has("name") && !input.isNull("name")) {
                    name = input.optString("name", name);
                }
                if (input.has("totalBytes") && !input.isNull("totalBytes")) {
                    totalBytes = Math.max(0L, input.optLong("totalBytes", totalBytes));
                }
                if (input.has("usedBytes") && !input.isNull("usedBytes")) {
                    usedBytes = Math.max(0L, input.optLong("usedBytes", usedBytes));
                }
                if (input.has("meteredOnly") && !input.isNull("meteredOnly")) {
                    meteredOnly = input.optBoolean("meteredOnly", true);
                }

                JSONObject persisted = new JSONObject();
                persisted.put("packageId", packageId);
                persisted.put("name", name);
                persisted.put("totalBytes", totalBytes);
                persisted.put("usedBytes", usedBytes);
                persisted.put("meteredOnly", meteredOnly);
                p.edit().putString(UsageMonitorService.KEY_PACKAGE_CONTEXT, persisted.toString()).commit();

                UsageMonitorService.setPackageContext(packageId, name, totalBytes, usedBytes, meteredOnly);
            }
            return "{\"ok\":true}";
        } catch (Exception e) {
            return "{}";
        }
    }

    // ---------------------------------------------------------------------
    // Prefs readers (callers hold UsageMonitorService.LOCK)
    // ---------------------------------------------------------------------

    private static long readTodayBytesLocked(SharedPreferences prefs) {
        try {
            String raw = prefs.getString(UsageMonitorService.KEY_DAILY_TOTALS, "{}");
            JSONObject dt = new JSONObject(raw);
            String today = UsageMonitorService.formatDate(System.currentTimeMillis());
            return Math.max(0L, dt.optLong(today, 0L));
        } catch (Exception e) {
            return 0L;
        }
    }

    private static UsageMonitorService.ContextSnapshot readContextFromPrefsLocked(SharedPreferences prefs) {
        try {
            String raw = prefs.getString(UsageMonitorService.KEY_PACKAGE_CONTEXT, null);
            if (raw == null || raw.isEmpty()) return null;
            JSONObject o = new JSONObject(raw);
            return new UsageMonitorService.ContextSnapshot(
                    o.optString("packageId", ""),
                    o.optString("name", ""),
                    o.optLong("totalBytes", 0L),
                    o.optLong("usedBytes", 0L),
                    o.optBoolean("meteredOnly", true),
                    0L
            );
        } catch (Exception e) {
            return null;
        }
    }
}
