package com.mobilerts.game;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import java.io.File;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(OtaUpdaterPlugin.class);
        registerPlugin(HapticsNativePlugin.class);
        super.onCreate(savedInstanceState);

        SharedPreferences prefs = getSharedPreferences(OtaUpdaterPlugin.PREFS_NAME, Context.MODE_PRIVATE);
        String activePath = prefs.getString(OtaUpdaterPlugin.KEY_ACTIVE_PATH, null);
        boolean pendingBoot = prefs.getBoolean(OtaUpdaterPlugin.KEY_PENDING_BOOT, false);

        if (activePath != null) {
            File indexFile = new File(activePath, "index.html");
            if (pendingBoot) {
                // Previous OTA launch failed to call confirmBoot() — auto-rollback to built-in APK bundle!
                prefs.edit().clear().apply();
            } else if (indexFile.exists()) {
                prefs.edit().putBoolean(OtaUpdaterPlugin.KEY_PENDING_BOOT, true).apply();
                this.bridge.setServerBasePath(activePath);
            } else {
                prefs.edit().clear().apply();
            }
        }
    }
}
