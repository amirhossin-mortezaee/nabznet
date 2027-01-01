package ir.nabznet.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Starts the background usage monitor after the device boots so data accounting
 * continues without the user opening the app.
 */
public class BootReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (action == null) return;
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)) return;

        try {
            Intent serviceIntent = new Intent(context, UsageMonitorService.class);
            context.startForegroundService(serviceIntent);
        } catch (Exception ignored) {
            // Never crash the app because of boot-time foreground restrictions.
        }
    }
}
