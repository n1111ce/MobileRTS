package com.mobilerts.game;

import android.content.Context;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Native Android Hardware Haptics Plugin.
 * Uses Android VibrationEffect (EFFECT_TICK, EFFECT_CLICK, EFFECT_DOUBLE_CLICK,
 * EFFECT_HEAVY_CLICK, and precise one-shot pulses) for crisp, reliable tactile
 * feedback on Samsung, Pixel, and all modern Android devices.
 */
@CapacitorPlugin(name = "HapticsNative")
public class HapticsNativePlugin extends Plugin {
    private Vibrator getVibrator() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            VibratorManager vm = (VibratorManager) ctx.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
            return vm != null ? vm.getDefaultVibrator() : null;
        }
        return (Vibrator) ctx.getSystemService(Context.VIBRATOR_SERVICE);
    }

    @PluginMethod
    public void impact(PluginCall call) {
        String style = call.getString("style", "tap");
        Vibrator v = getVibrator();
        if (v == null || !v.hasVibrator()) {
            call.resolve();
            return;
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                switch (style) {
                    case "tick":
                        v.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK));
                        break;
                    case "lock":
                        v.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_DOUBLE_CLICK));
                        break;
                    case "heavy":
                        v.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_HEAVY_CLICK));
                        break;
                    case "confirm":
                        v.vibrate(VibrationEffect.createWaveform(new long[]{0, 14, 24, 18}, new int[]{0, 180, 0, 230}, -1));
                        break;
                    case "warn":
                        v.vibrate(VibrationEffect.createWaveform(new long[]{0, 24, 30, 24}, new int[]{0, 220, 0, 220}, -1));
                        break;
                    default:
                        v.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_CLICK));
                        break;
                }
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                int ms = "tick".equals(style) ? 8 : "heavy".equals(style) ? 28 : 14;
                v.vibrate(VibrationEffect.createOneShot(ms, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(14);
            }
        } catch (Exception ignored) {
            // Never crash gameplay on restricted devices
        }
        call.resolve();
    }
}
