package ir.nabznet.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.TrafficStats;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.os.SystemClock;
import android.webkit.JavascriptInterface;

import org.json.JSONObject;

import java.util.Locale;

/**
 * Samples the device's live network traffic with TrafficStats and keeps an
 * ongoing notification up to date with download/upload speed and session usage.
 */
public class LiveTrafficNotifier {

    private static final String CHANNEL_ID = "nabznet_live_usage";
    private static final int NOTIFICATION_ID = 8765;
    private static final long SAMPLE_INTERVAL_MS = 1000L;

    private final Context context;
    private final NotificationManager notificationManager;
    private final Handler handler = new Handler(Looper.getMainLooper());

    private volatile boolean running = false;
    private volatile long lastRxBytes = -1;
    private volatile long lastTxBytes = -1;
    private volatile long lastSampleTime = 0;
    private volatile long sessionBytes = 0;
    private volatile long lastRxSpeed = 0;
    private volatile long lastTxSpeed = 0;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (!running) return;
            sampleAndNotify();
            handler.postDelayed(this, SAMPLE_INTERVAL_MS);
        }
    };

    public LiveTrafficNotifier(Context context) {
        this.context = context.getApplicationContext();
        this.notificationManager = (NotificationManager) this.context.getSystemService(Context.NOTIFICATION_SERVICE);
        ensureChannel();
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || notificationManager == null) return;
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

    public boolean hasPermission() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    public void start() {
        if (running) return;
        running = true;
        lastRxBytes = readRxBytes();
        lastTxBytes = readTxBytes();
        lastSampleTime = SystemClock.elapsedRealtime();
        sessionBytes = 0;
        handler.post(tick);
    }

    public void stop() {
        running = false;
        handler.removeCallbacks(tick);
        if (notificationManager != null) {
            notificationManager.cancel(NOTIFICATION_ID);
        }
    }

    private long readRxBytes() {
        long total = TrafficStats.getTotalRxBytes();
        if (total >= 0) return total;
        long uid = TrafficStats.getUidRxBytes(Process.myUid());
        return Math.max(0, uid);
    }

    private long readTxBytes() {
        long total = TrafficStats.getTotalTxBytes();
        if (total >= 0) return total;
        long uid = TrafficStats.getUidTxBytes(Process.myUid());
        return Math.max(0, uid);
    }

    private void sampleAndNotify() {
        long now = SystemClock.elapsedRealtime();
        long rxBytes = readRxBytes();
        long txBytes = readTxBytes();

        long elapsedMs = now - lastSampleTime;
        long deltaRx = 0;
        long deltaTx = 0;
        if (lastSampleTime > 0 && elapsedMs > 0 && rxBytes >= lastRxBytes && txBytes >= lastTxBytes) {
            deltaRx = rxBytes - lastRxBytes;
            deltaTx = txBytes - lastTxBytes;
            sessionBytes += deltaRx + deltaTx;
        }

        long rxSpeed = elapsedMs > 0 ? Math.round((deltaRx * 1000.0) / elapsedMs) : 0;
        long txSpeed = elapsedMs > 0 ? Math.round((deltaTx * 1000.0) / elapsedMs) : 0;
        lastRxSpeed = rxSpeed;
        lastTxSpeed = txSpeed;

        lastRxBytes = rxBytes;
        lastTxBytes = txBytes;
        lastSampleTime = now;

        if (hasPermission()) {
            postNotification(rxSpeed, txSpeed);
        }
    }

    /**
     * Exposed to the bundled web UI as window.NabzAndroid.getTrafficStats().
     * Lets the Android app show live traffic on its own, with no PC server.
     */
    @JavascriptInterface
    public String getTrafficStats() {
        try {
            JSONObject obj = new JSONObject();
            obj.put("rxSpeed", lastRxSpeed);
            obj.put("txSpeed", lastTxSpeed);
            obj.put("rxBytes", Math.max(0, lastRxBytes));
            obj.put("txBytes", Math.max(0, lastTxBytes));
            obj.put("sessionBytes", sessionBytes);
            obj.put("running", running);
            return obj.toString();
        } catch (Exception e) {
            return "{}";
        }
    }

    private void postNotification(long rxSpeed, long txSpeed) {
        if (notificationManager == null) return;
        try {
            Intent intent = new Intent(context, MainActivity.class);
            intent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent contentIntent = PendingIntent.getActivity(
                    context,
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
            String sessionLine = "مصرف این نشست: " + formatBytes(sessionBytes);

            Notification.Builder builder = new Notification.Builder(context, CHANNEL_ID)
                    .setSmallIcon(R.drawable.ic_stat_nabz)
                    .setContentTitle(title)
                    .setContentText(sessionLine)
                    .setStyle(new Notification.BigTextStyle().bigText(title + "\n" + sessionLine))
                    .setContentIntent(contentIntent)
                    .setOngoing(true)
                    .setOnlyAlertOnce(true)
                    .setSilent(true)
                    .setShowWhen(false)
                    .setCategory(Notification.CATEGORY_STATUS)
                    .setVisibility(Notification.VISIBILITY_PUBLIC);

            notificationManager.notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Permission may have been revoked while the monitor is running.
        }
    }

    private static String formatSpeed(long bytesPerSec) {
        long value = Math.max(0, bytesPerSec);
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
        long value = Math.max(0, bytes);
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
