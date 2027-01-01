package ir.nabznet.app;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private static final int NOTIFICATION_PERMISSION_REQUEST = 8765;
    private LiveTrafficNotifier liveTrafficNotifier;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        liveTrafficNotifier = new LiveTrafficNotifier(this);
        if (!liveTrafficNotifier.hasPermission() && Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFICATION_PERMISSION_REQUEST);
        }
        liveTrafficNotifier.start();
        // Standalone mobile live traffic: expose the sampler to the bundled web app.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(liveTrafficNotifier, "NabzAndroid");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == NOTIFICATION_PERMISSION_REQUEST && liveTrafficNotifier != null) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                liveTrafficNotifier.start();
            }
        }
    }

    @Override
    public void onDestroy() {
        // Do NOT stop the usage monitor: it must keep running in the background
        // even when the Activity is destroyed. Only drop our reference.
        liveTrafficNotifier = null;
        super.onDestroy();
    }
}
