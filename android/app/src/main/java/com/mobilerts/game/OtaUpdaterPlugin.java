package com.mobilerts.game;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Native Capacitor OTA Updater Plugin.
 *
 * Extracts cryptographically verified web/game bundles into app-private storage
 * and switches Capacitor's WebView server base path live—with zero APK signature
 * mismatch and automatic crash-safe rollback to built-in assets if boot fails.
 */
@CapacitorPlugin(name = "OtaUpdater")
public class OtaUpdaterPlugin extends Plugin {
    public static final String PREFS_NAME = "mobilerts_ota";
    public static final String KEY_ACTIVE_PATH = "active_bundle_path";
    public static final String KEY_ACTIVE_VERSION = "active_bundle_version";
    public static final String KEY_PENDING_BOOT = "pending_boot";

    @PluginMethod
    public void getActiveVersion(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String path = prefs.getString(KEY_ACTIVE_PATH, null);
        String version = prefs.getString(KEY_ACTIVE_VERSION, null);
        JSObject ret = new JSObject();
        ret.put("isOta", path != null && new File(path, "index.html").exists());
        ret.put("version", version != null ? version : "");
        call.resolve(ret);
    }

    @PluginMethod
    public void confirmBoot(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_PENDING_BOOT, false).apply();
        JSObject ret = new JSObject();
        ret.put("confirmed", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void resetToBuiltin(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().clear().apply();
        getActivity().runOnUiThread(() -> getBridge().setServerBasePath("public"));
        JSObject ret = new JSObject();
        ret.put("reset", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void installBundle(PluginCall call) {
        String version = call.getString("version");
        String zipBase64 = call.getString("zipBase64");
        String expectedSha256 = call.getString("expectedSha256");

        if (version == null || zipBase64 == null || expectedSha256 == null) {
            call.reject("Missing version, zipBase64, or expectedSha256");
            return;
        }

        // Sanitize version string to safe folder name
        String safeVersion = version.replaceAll("[^a-zA-Z0-9._-]", "_");

        try {
            byte[] zipBytes = Base64.decode(zipBase64, Base64.DEFAULT);

            // Re-verify SHA-256 natively before touching disk
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] digest = md.digest(zipBytes);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest) {
                hex.append(String.format("%02x", b));
            }
            if (!hex.toString().equalsIgnoreCase(expectedSha256)) {
                call.reject("Native SHA-256 verification failed");
                return;
            }

            File bundlesRoot = new File(getContext().getFilesDir(), "ota_bundles");
            File targetDir = new File(bundlesRoot, safeVersion);
            if (targetDir.exists()) {
                deleteRecursive(targetDir);
            }
            if (!targetDir.mkdirs()) {
                call.reject("Failed to create OTA bundle directory");
                return;
            }

            String canonicalTarget = targetDir.getCanonicalPath();
            try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
                ZipEntry entry;
                byte[] buffer = new byte[8192];
                while ((entry = zis.getNextEntry()) != null) {
                    File outFile = new File(targetDir, entry.getName());
                    // Zip-Slip path traversal protection
                    if (!outFile.getCanonicalPath().startsWith(canonicalTarget + File.separator)) {
                        call.reject("Unsafe zip entry path blocked: " + entry.getName());
                        return;
                    }
                    if (entry.isDirectory()) {
                        outFile.mkdirs();
                    } else {
                        File parent = outFile.getParentFile();
                        if (parent != null && !parent.exists()) {
                            parent.mkdirs();
                        }
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            int len;
                            while ((len = zis.read(buffer)) > 0) {
                                fos.write(buffer, 0, len);
                            }
                        }
                    }
                    zis.closeEntry();
                }
            }

            File indexFile = new File(targetDir, "index.html");
            if (!indexFile.exists()) {
                deleteRecursive(targetDir);
                call.reject("OTA bundle missing index.html");
                return;
            }

            SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                .putString(KEY_ACTIVE_PATH, targetDir.getAbsolutePath())
                .putString(KEY_ACTIVE_VERSION, version)
                .putBoolean(KEY_PENDING_BOOT, true)
                .apply();

            JSObject ret = new JSObject();
            ret.put("installed", true);
            ret.put("version", version);
            call.resolve(ret);

            // Live-reload WebView onto the new OTA bundle!
            String finalPath = targetDir.getAbsolutePath();
            getActivity().runOnUiThread(() -> getBridge().setServerBasePath(finalPath));
        } catch (Exception e) {
            call.reject("OTA install error: " + e.getMessage());
        }
    }

    private void deleteRecursive(File file) {
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursive(child);
                }
            }
        }
        file.delete();
    }
}
