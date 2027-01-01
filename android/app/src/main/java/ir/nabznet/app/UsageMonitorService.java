package ir.nabznet.app;

import android.app.AppOpsManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.usage.NetworkStats;
import android.app.usage.NetworkStatsManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.TrafficStats;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Process;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.Calendar;
import java.util.HashMap;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Foreground service that samples the device's network traffic, attributes it
 * to apps (per-UID) and keeps persistent, cumulative usage buckets in
 * SharedPreferences so the web UI can turn them into usage logs.
 *
 * It also keeps an ongoing notification with live speeds, today's usage and
 * the remaining data of the active package.
 */
public class UsageMonitorService extends Service {

    // SharedPreferences contract (also read/written by LiveTrafficNotifier).
    static final String PREFS = "nabz_usage_monitor";
    static final String KEY_BUCKETS = "buckets";
    static final String KEY_ACKED = "acked";
    static final String KEY_DAILY_TOTALS = "dailyTotals";
    static final String KEY_PACKAGE_CONTEXT = "packageContext";
    static final String KEY_APP_USAGE = "appUsage";
    static final Object LOCK = new Object();

    static final String CHANNEL_ID = "nabznet_live_usage";
    static final int NOTIFICATION_ID = 8765;
    private static final long SAMPLE_INTERVAL_MS = 1000L;
    private static final long UID_CACHE_REFRESH_MS = 60000L;
    private static final long ATTRIBUTION_INTERVAL_MS = 5000L;
    private static final String TOTAL_USAGE_APP_NAME = "مصرف اینترنت";

    // Snapshot fields consumed by the JS bridge (LiveTrafficNotifier).
    public static volatile long rxSpeed = 0L;
    public static volatile long txSpeed = 0L;
    public static volatile long rxBytes = 0L;
    public static volatile long txBytes = 0L;
    public static volatile long sessionBytes = 0L;
    public static volatile boolean running = false;

    // Active package context (persisted by the bridge, consumed here).
    public static volatile PackageContext packageContext = null;

    public static final class PackageContext {
        public volatile String packageId = "";
        public volatile String name = "";
        public volatile long totalBytes = 0L;
        public volatile long usedBytes = 0L;
        public volatile boolean meteredOnly = true;
        public volatile long addedSinceContext = 0L;
    }

    public static final class ContextSnapshot {
        public final String packageId;
        public final String name;
        public final long totalBytes;
        public final long usedBytes;
        public final boolean meteredOnly;
        public final long addedSinceContext;

        public ContextSnapshot(String packageId, String name, long totalBytes, long usedBytes, boolean meteredOnly, long addedSinceContext) {
            this.packageId = packageId != null ? packageId : "";
            this.name = name != null ? name : "";
            this.totalBytes = Math.max(0L, totalBytes);
            this.usedBytes = Math.max(0L, usedBytes);
            this.meteredOnly = meteredOnly;
            this.addedSinceContext = Math.max(0L, addedSinceContext);
        }

        public long remainingBytes() {
            return Math.max(0L, totalBytes - usedBytes - addedSinceContext);
        }
    }

    private static final class UidInfo {
        final String packageName;
        final String label;

        UidInfo(String packageName, String label) {
            this.packageName = packageName != null ? packageName : "";
            this.label = label != null ? label : "";
        }
    }

    private static final class Bucket {
        String key;
        String date;
        String packageId;
        String appPackage;
        String appName;
        long bytes;
    }

    private NotificationManager notificationManager;
    private HandlerThread handlerThread;
    private Handler handler;

    private long lastTotalRx = -1L;
    private long lastTotalTx = -1L;
    private long lastSampleElapsed = 0L;
    private long lastAppFlushElapsed = 0L;
    private final Map<Integer, Long> lastUidCumulative = new HashMap<>();
    private boolean attrInitialized = false;
    private String attrDay = "";
    private boolean attrMeteredOnly = true;
    private final Map<String, Bucket> buckets = new LinkedHashMap<>();
    private final Map<String, Long> dailyTotals = new HashMap<>();
    private final Map<String, Long> appUsage = new LinkedHashMap<>();

    private final Map<Integer, UidInfo> uidCache = new HashMap<>();
    private final Object uidLock = new Object();
    private final ReentrantLock uidCacheLock = new ReentrantLock();
    private long uidCacheBuiltAt = 0L;

    // Static packageName -> label snapshot so the bridge can resolve labels.
    private static volatile Map<String, String> appLabelsSnapshot = new HashMap<>();

    private String lastPruneDate = "";

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            try {
                sample();
            } catch (Exception ignored) {
                // Keep the monitor alive even if a single sample fails.
            }
            if (running && handler != null) {
                handler.postDelayed(this, SAMPLE_INTERVAL_MS);
            }
        }
    };

    // ---------------------------------------------------------------------
    // Static helpers shared with LiveTrafficNotifier
    // ---------------------------------------------------------------------

    static String formatDate(long millis) {
        Calendar cal = Calendar.getInstance();
        cal.setTimeInMillis(millis);
        return String.format(
                Locale.US,
                "%04d-%02d-%02d",
                cal.get(Calendar.YEAR),
                cal.get(Calendar.MONTH) + 1,
                cal.get(Calendar.DAY_OF_MONTH)
        );
    }

    private static String formatDateDaysAgo(int daysAgo) {
        Calendar cal = Calendar.getInstance();
        cal.add(Calendar.DAY_OF_YEAR, -daysAgo);
        return formatDate(cal.getTimeInMillis());
    }

    public static ContextSnapshot snapshotPackageContext() {
        PackageContext ctx = packageContext;
        if (ctx == null) return null;
        synchronized (ctx) {
            return new ContextSnapshot(
                    ctx.packageId,
                    ctx.name,
                    ctx.totalBytes,
                    ctx.usedBytes,
                    ctx.meteredOnly,
                    ctx.addedSinceContext
            );
        }
    }

    public static Map<String, String> snapshotAppLabels() {
        Map<String, String> current = appLabelsSnapshot;
        if (current == null) return new HashMap<>();
        return new HashMap<>(current);
    }

    public static boolean hasUsageAccess(Context context) {
        if (context == null) return false;
        try {
            AppOpsManager appOps = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            if (appOps == null) return false;
            int mode = appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.getPackageName()
            );
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Exception ignored) {
            return false;
        }
    }

    private static long startOfTodayMillis() {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTimeInMillis();
    }

    public static void setPackageContext(String packageId, String name, long totalBytes, long usedBytes, boolean meteredOnly) {
        synchronized (UsageMonitorService.class) {
            PackageContext ctx = packageContext;
            if (ctx == null) {
                ctx = new PackageContext();
                packageContext = ctx;
            }
            synchronized (ctx) {
                ctx.packageId = packageId != null ? packageId : "";
                ctx.name = name != null ? name : "";
                ctx.totalBytes = Math.max(0L, totalBytes);
                ctx.usedBytes = Math.max(0L, usedBytes);
                ctx.meteredOnly = meteredOnly;
                ctx.addedSinceContext = 0L;
            }
        }
    }

    // ---------------------------------------------------------------------
    // Service lifecycle
    // ---------------------------------------------------------------------

    @Override
    public void onCreate() {
        super.onCreate();

        notificationManager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        ensureChannel();

        sessionBytes = 0L;
        rxSpeed = 0L;
        txSpeed = 0L;
        running = true;
        lastTotalRx = -1L;
        lastTotalTx = -1L;
        lastSampleElapsed = 0L;
        lastAppFlushElapsed = 0L;
        lastUidCumulative.clear();
        attrInitialized = false;
        attrDay = "";
        attrMeteredOnly = true;
        uidCacheBuiltAt = 0L;

        loadState();
        lastPruneDate = formatDate(System.currentTimeMillis());
        pruneOldEntries();

        try {
            startForeground(NOTIFICATION_ID, buildNotification());
        } catch (Exception ignored) {
            // Foreground restrictions: keep sampling best-effort, never crash.
        }

        handlerThread = new HandlerThread("NabzUsageMonitor");
        handlerThread.start();
        handler = new Handler(handlerThread.getLooper());
        handler.post(tick);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        running = false;
        try {
            if (handler != null) {
                handler.removeCallbacks(tick);
            }
            if (handlerThread != null) {
                handlerThread.quitSafely();
            }
        } catch (Exception ignored) {
        }
        try {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    private void ensureChannel() {
        if (notificationManager == null) return;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "پایش لحظه‌ای ترافیک اینترنت",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("نمایش سرعت دانلود، آپلود و مصرف لحظه‌ای اینترنت");
        channel.setShowBadge(false);
        channel.enableLights(false);
        channel.enableVibration(false);
        channel.setSound(null, null);
        notificationManager.createNotificationChannel(channel);
    }

    // ---------------------------------------------------------------------
    // Sampling & accounting
    // ---------------------------------------------------------------------

    private void sample() {
        long nowElapsed = SystemClock.elapsedRealtime();
        long elapsed = lastSampleElapsed > 0L ? nowElapsed - lastSampleElapsed : 0L;
        lastSampleElapsed = nowElapsed;

        long rx = TrafficStats.getTotalRxBytes();
        long tx = TrafficStats.getTotalTxBytes();

        long deltaRx = 0L;
        long deltaTx = 0L;
        if (rx >= 0) {
            if (lastTotalRx >= 0 && rx >= lastTotalRx) {
                deltaRx = rx - lastTotalRx;
            }
            // Counter reset (rx < lastTotalRx) or first sample: delta stays 0, baseline resets.
            lastTotalRx = rx;
        }
        if (tx >= 0) {
            if (lastTotalTx >= 0 && tx >= lastTotalTx) {
                deltaTx = tx - lastTotalTx;
            }
            lastTotalTx = tx;
        }

        if (elapsed > 0L) {
            rxSpeed = Math.round((deltaRx * 1000.0) / elapsed);
            txSpeed = Math.round((deltaTx * 1000.0) / elapsed);
        } else {
            rxSpeed = 0L;
            txSpeed = 0L;
        }
        rxBytes = rx >= 0 ? rx : Math.max(0L, lastTotalRx);
        txBytes = tx >= 0 ? tx : Math.max(0L, lastTotalTx);

        // Refresh the UID -> app cache at start and every ~60 seconds.
        if (uidCacheBuiltAt == 0L || nowElapsed - uidCacheBuiltAt >= UID_CACHE_REFRESH_MS) {
            refreshUidCache(nowElapsed);
        }

        PackageContext ctx = packageContext;
        String packageId = ctx != null && ctx.packageId != null ? ctx.packageId : "";
        boolean meteredOnly = ctx != null ? ctx.meteredOnly : true;
        long totalDelta = deltaRx + deltaTx;
        boolean countNow = !meteredOnly || isMeteredNetwork();

        String today = formatDate(System.currentTimeMillis());
        if (!today.equals(lastPruneDate)) {
            lastPruneDate = today;
            pruneOldEntries();
        }

        if (countNow && totalDelta > 0L) {
            // Stream A: real-time total usage (package deduction + daily trend).
            addToBucket(today, packageId, "", TOTAL_USAGE_APP_NAME, totalDelta);

            Long curDaily = dailyTotals.get(today);
            dailyTotals.put(today, (curDaily != null ? curDaily : 0L) + totalDelta);

            sessionBytes += totalDelta;
            if (ctx != null) {
                synchronized (ctx) {
                    ctx.addedSinceContext += totalDelta;
                }
            }

            persistState();
        }

        // Stream B: per-app display stats from NetworkStatsManager, every 5 seconds,
        // independent of total deltas.
        if (lastAppFlushElapsed == 0L || nowElapsed - lastAppFlushElapsed >= ATTRIBUTION_INTERVAL_MS) {
            if (hasUsageAccess(this)) {
                lastAppFlushElapsed = nowElapsed;
                flushAppUsage(today);
            }
        }

        updateNotification();
    }

    private void flushAppUsage(String today) {
        PackageContext ctx = packageContext;
        boolean meteredOnly = ctx != null ? ctx.meteredOnly : true;

        NetworkStatsManager nsm = null;
        try {
            nsm = (NetworkStatsManager) getSystemService(Context.NETWORK_STATS_SERVICE);
        } catch (Exception ignored) {
        }
        if (nsm == null) return;

        long startOfDay = startOfTodayMillis();
        long now = System.currentTimeMillis();

        Map<Integer, Long> mobile = null;
        try {
            mobile = queryCumulativeByUid(nsm, ConnectivityManager.TYPE_MOBILE, startOfDay, now);
        } catch (Exception ignored) {
            mobile = null;
        }
        Map<Integer, Long> wifi = null;
        if (!meteredOnly) {
            try {
                wifi = queryCumulativeByUid(nsm, ConnectivityManager.TYPE_WIFI, startOfDay, now);
            } catch (Exception ignored) {
                wifi = null;
            }
        }
        if (mobile == null && wifi == null) {
            // Query failure: keep baselines and retry next interval.
            return;
        }

        Map<Integer, Long> cumulative = new HashMap<>();
        if (mobile != null) {
            cumulative.putAll(mobile);
        }
        if (wifi != null) {
            for (Map.Entry<Integer, Long> e : wifi.entrySet()) {
                Long prev = cumulative.get(e.getKey());
                long add = e.getValue() != null ? e.getValue() : 0L;
                cumulative.put(e.getKey(), (prev != null ? prev : 0L) + add);
            }
        }

        if (!attrInitialized || !today.equals(attrDay) || meteredOnly != attrMeteredOnly) {
            // Establish a fresh baseline; attribute no delta this round.
            lastUidCumulative.clear();
            lastUidCumulative.putAll(cumulative);
            attrInitialized = true;
            attrDay = today;
            attrMeteredOnly = meteredOnly;
            return;
        }

        Map<Integer, UidInfo> cacheSnapshot;
        synchronized (uidLock) {
            cacheSnapshot = new HashMap<>(uidCache);
        }

        boolean changed = false;
        for (Map.Entry<Integer, Long> e : cumulative.entrySet()) {
            int uid = e.getKey();
            long cur = e.getValue() != null ? e.getValue() : 0L;
            Long prevObj = lastUidCumulative.get(uid);
            lastUidCumulative.put(uid, cur);
            if (prevObj == null) {
                continue;
            }
            long prev = prevObj;
            if (cur <= prev) {
                // No change or counter reset: baseline already updated.
                continue;
            }
            long d = cur - prev;
            UidInfo info = cacheSnapshot.get(uid);
            String pkg = info != null && info.packageName != null ? info.packageName : "";
            if (pkg.isEmpty()) {
                continue;
            }
            Long existing = appUsage.get(pkg);
            appUsage.put(pkg, (existing != null ? existing : 0L) + d);
            changed = true;
        }

        if (changed) {
            persistState();
        }
    }

    private static Map<Integer, Long> queryCumulativeByUid(NetworkStatsManager nsm, int networkType, long startTime, long endTime) {
        NetworkStats stats = null;
        try {
            stats = nsm.querySummary(networkType, null, startTime, endTime);
            if (stats == null) return null;
            Map<Integer, Long> result = new HashMap<>();
            NetworkStats.Bucket bucket = new NetworkStats.Bucket();
            while (stats.hasNextBucket()) {
                stats.getNextBucket(bucket);
                int uid = bucket.getUid();
                if (uid < 0) continue;
                long bytes = Math.max(0L, bucket.getRxBytes()) + Math.max(0L, bucket.getTxBytes());
                Long prev = result.get(uid);
                result.put(uid, (prev != null ? prev : 0L) + bytes);
            }
            return result;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (stats != null) {
                try {
                    stats.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private boolean isMeteredNetwork() {
        try {
            ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            Network active = cm.getActiveNetwork();
            if (active == null) return false;
            NetworkCapabilities caps = cm.getNetworkCapabilities(active);
            return caps != null
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && !caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED);
        } catch (Exception ignored) {
            return false;
        }
    }

    private void refreshUidCache(long nowElapsed) {
        if (!uidCacheLock.tryLock()) return;
        try {
            Map<Integer, UidInfo> fresh = new HashMap<>();
            Map<String, String> labels = new HashMap<>();
            PackageManager pm = getPackageManager();
            if (pm != null) {
                List<ApplicationInfo> apps = pm.getInstalledApplications(0);
                if (apps != null) {
                    for (int i = 0; i < apps.size(); i++) {
                        ApplicationInfo ai = apps.get(i);
                        if (ai == null) continue;
                        String pkg = ai.packageName != null ? ai.packageName : "";
                        String label = pkg;
                        try {
                            CharSequence cs = pm.getApplicationLabel(ai);
                            if (cs != null && cs.length() > 0) {
                                label = cs.toString();
                            }
                        } catch (Exception ignored) {
                        }
                        if (!fresh.containsKey(ai.uid)) {
                            fresh.put(ai.uid, new UidInfo(pkg, label));
                        }
                        if (!pkg.isEmpty() && !labels.containsKey(pkg)) {
                            labels.put(pkg, label);
                        }
                    }
                }
            }
            uidCacheBuiltAt = nowElapsed;
            synchronized (uidLock) {
                uidCache.clear();
                uidCache.putAll(fresh);
            }
            appLabelsSnapshot = labels;
        } catch (Exception ignored) {
            // Keep the previous cache if PackageManager fails.
        } finally {
            uidCacheLock.unlock();
        }
    }

    private void addToBucket(String date, String packageId, String appPackage, String appName, long delta) {
        String key = date + "|" + packageId + "|" + appPackage;
        Bucket b = buckets.get(key);
        if (b == null) {
            b = new Bucket();
            b.key = key;
            b.date = date;
            b.packageId = packageId != null ? packageId : "";
            b.appPackage = appPackage != null ? appPackage : "";
            b.appName = appName != null ? appName : "";
            b.bytes = 0L;
            buckets.put(key, b);
        } else if (appName != null && !appName.isEmpty() && (b.appName == null || b.appName.isEmpty())) {
            b.appName = appName;
        }
        b.bytes += delta;
    }

    // ---------------------------------------------------------------------
    // Persistence
    // ---------------------------------------------------------------------

    private void loadState() {
        synchronized (LOCK) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            buckets.clear();
            dailyTotals.clear();
            appUsage.clear();
            try {
                JSONArray arr = new JSONArray(prefs.getString(KEY_BUCKETS, "[]"));
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    Bucket b = new Bucket();
                    b.key = o.optString("key", "");
                    b.date = o.optString("date", "");
                    b.packageId = o.optString("packageId", "");
                    b.appPackage = o.optString("appPackage", "");
                    b.appName = o.optString("appName", "");
                    b.bytes = o.optLong("bytes", 0L);
                    if (!b.key.isEmpty()) {
                        buckets.put(b.key, b);
                    }
                }
            } catch (Exception ignored) {
            }
            try {
                JSONObject dt = new JSONObject(prefs.getString(KEY_DAILY_TOTALS, "{}"));
                Iterator<String> keys = dt.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    dailyTotals.put(k, dt.optLong(k, 0L));
                }
            } catch (Exception ignored) {
            }
            try {
                JSONObject au = new JSONObject(prefs.getString(KEY_APP_USAGE, "{}"));
                Iterator<String> keys = au.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    long v = au.optLong(k, 0L);
                    if (!k.isEmpty() && v > 0L) {
                        appUsage.put(k, v);
                    }
                }
            } catch (Exception ignored) {
            }
            if (packageContext == null) {
                try {
                    String raw = prefs.getString(KEY_PACKAGE_CONTEXT, null);
                    if (raw != null && !raw.isEmpty()) {
                        JSONObject o = new JSONObject(raw);
                        setPackageContext(
                                o.optString("packageId", ""),
                                o.optString("name", ""),
                                o.optLong("totalBytes", 0L),
                                o.optLong("usedBytes", 0L),
                                o.optBoolean("meteredOnly", true)
                        );
                    }
                } catch (Exception ignored) {
                }
            }
        }
    }

    private void persistState() {
        synchronized (LOCK) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            persistStateLocked(prefs);
        }
    }

    private void persistStateLocked(SharedPreferences prefs) {
        try {
            JSONArray arr = new JSONArray();
            for (Bucket b : buckets.values()) {
                JSONObject o = new JSONObject();
                o.put("key", b.key);
                o.put("date", b.date);
                o.put("packageId", b.packageId);
                o.put("appPackage", b.appPackage);
                o.put("appName", b.appName);
                o.put("bytes", b.bytes);
                arr.put(o);
            }
            JSONObject dt = new JSONObject();
            for (Map.Entry<String, Long> e : dailyTotals.entrySet()) {
                dt.put(e.getKey(), e.getValue() != null ? e.getValue().longValue() : 0L);
            }
            JSONObject appObj = new JSONObject();
            for (Map.Entry<String, Long> e : appUsage.entrySet()) {
                appObj.put(e.getKey(), e.getValue() != null ? e.getValue().longValue() : 0L);
            }
            prefs.edit()
                    .putString(KEY_BUCKETS, arr.toString())
                    .putString(KEY_DAILY_TOTALS, dt.toString())
                    .putString(KEY_APP_USAGE, appObj.toString())
                    .commit();
        } catch (Exception ignored) {
        }
    }

    private void pruneOldEntries() {
        String cutoff = formatDateDaysAgo(3);
        synchronized (LOCK) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            JSONObject acked;
            try {
                acked = new JSONObject(prefs.getString(KEY_ACKED, "{}"));
            } catch (Exception e) {
                acked = new JSONObject();
            }
            boolean ackedChanged = false;
            boolean stateChanged = false;

            // Never drop usage that the web UI has not acknowledged yet, even if
            // the app has not been opened for many days. Only old, delivered
            // buckets are pruned to keep the stored JSON small.
            Iterator<Map.Entry<String, Bucket>> bit = buckets.entrySet().iterator();
            while (bit.hasNext()) {
                Bucket b = bit.next().getValue();
                String d = b != null && b.date != null ? b.date : "";
                if (d.isEmpty() || d.compareTo(cutoff) >= 0) continue;
                long ackedBytes = acked.optLong(b.key, 0L);
                if (b.bytes <= ackedBytes) {
                    bit.remove();
                    stateChanged = true;
                }
            }

            // Drop acked entries whose bucket no longer exists.
            List<String> removeAck = new ArrayList<>();
            Iterator<String> kit = acked.keys();
            while (kit.hasNext()) {
                String k = kit.next();
                if (!buckets.containsKey(k)) {
                    removeAck.add(k);
                }
            }
            for (int i = 0; i < removeAck.size(); i++) {
                acked.remove(removeAck.get(i));
                ackedChanged = true;
            }

            Iterator<Map.Entry<String, Long>> dit = dailyTotals.entrySet().iterator();
            while (dit.hasNext()) {
                String d = dit.next().getKey();
                if (d != null && !d.isEmpty() && d.compareTo(cutoff) < 0) {
                    dit.remove();
                    stateChanged = true;
                }
            }

            if (ackedChanged) {
                try {
                    prefs.edit().putString(KEY_ACKED, acked.toString()).commit();
                } catch (Exception ignored) {
                }
            }
            if (stateChanged) {
                persistStateLocked(prefs);
            }
        }
    }

    // ---------------------------------------------------------------------
    // Notification
    // ---------------------------------------------------------------------

    private long todayBytes() {
        String today = formatDate(System.currentTimeMillis());
        Long v = dailyTotals.get(today);
        return v != null ? v : 0L;
    }

    private Notification buildNotification() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                0,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        String title = String.format(
                Locale.US,
                "\u200Eدانلود %s  |  آپلود %s",
                formatSpeed(rxSpeed),
                formatSpeed(txSpeed)
        );

        String todayLine = "امروز: " + formatBytes(todayBytes());
        String text;
        String pkgLine = "";

        PackageContext ctx = packageContext;
        if (ctx != null) {
            String name;
            long total;
            long used;
            long added;
            synchronized (ctx) {
                String pid = ctx.packageId != null ? ctx.packageId : "";
                name = ctx.name != null ? ctx.name : "";
                if (name.isEmpty()) name = pid;
                total = ctx.totalBytes;
                used = ctx.usedBytes;
                added = ctx.addedSinceContext;
            }
            long remaining = Math.max(0L, total - used - added);
            text = todayLine + " • باقی‌مانده بسته: " + formatBytes(remaining);
            if (!name.isEmpty()) {
                pkgLine = "\nبسته: " + name;
            }
        } else {
            text = todayLine;
        }

        String bigText = title + "\n" + text + pkgLine;

        Notification.Builder builder = new Notification.Builder(this, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_nabz)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(bigText))
                .setContentIntent(contentIntent)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setCategory(Notification.CATEGORY_STATUS)
                .setVisibility(Notification.VISIBILITY_PUBLIC);

        return builder.build();
    }

    private void updateNotification() {
        if (notificationManager == null) return;
        try {
            notificationManager.notify(NOTIFICATION_ID, buildNotification());
        } catch (Exception ignored) {
            // Permission may have been revoked while the monitor is running.
        }
    }

    private static String formatSpeed(long bytesPerSec) {
        long value = Math.max(0L, bytesPerSec);
        if (value >= 1073741824L) {
            return String.format(Locale.US, "%.2f GB/s", value / 1073741824.0);
        }
        if (value >= 1048576L) {
            return String.format(Locale.US, "%.1f MB/s", value / 1048576.0);
        }
        if (value >= 1024L) {
            return String.format(Locale.US, "%.0f KB/s", value / 1024.0);
        }
        return value + " B/s";
    }

    private static String formatBytes(long bytes) {
        long value = Math.max(0L, bytes);
        if (value >= 1073741824L) {
            return String.format(Locale.US, "%.2f GB", value / 1073741824.0);
        }
        if (value >= 1048576L) {
            return String.format(Locale.US, "%.1f MB", value / 1048576.0);
        }
        if (value >= 1024L) {
            return String.format(Locale.US, "%.0f KB", value / 1024.0);
        }
        return value + " B";
    }
}
