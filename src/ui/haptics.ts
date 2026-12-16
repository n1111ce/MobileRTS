import { Capacitor, registerPlugin } from '@capacitor/core';

type HapticStyle = 'tap' | 'tick' | 'lock' | 'heavy' | 'confirm' | 'warn';

interface HapticsNativeInterface {
  impact(options: { style: HapticStyle }): Promise<void>;
}

const HapticsNative = registerPlugin<HapticsNativeInterface>('HapticsNative');

/**
 * Smart Tactile Haptic Feedback Engine.
 *
 * On Android (Capacitor), invokes our native HapticsNativePlugin using hardware
 * VibrationEffect (EFFECT_TICK, EFFECT_CLICK, EFFECT_DOUBLE_CLICK, EFFECT_HEAVY_CLICK).
 * Automatically falls back to Web Vibration API on mobile browsers.
 */
class HapticsEngine {
  enabled = true;
  private lastTickTime = 0;

  private trigger(style: HapticStyle, webPattern: number | number[]): void {
    if (!this.enabled) return;
    if (Capacitor.isNativePlatform()) {
      HapticsNative.impact({ style }).catch(() => {
        // Fallback if running on older APK without HapticsNativePlugin
        this.webVibrate(webPattern);
      });
      return;
    }
    this.webVibrate(webPattern);
  }

  private webVibrate(pattern: number | number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on desktop or before user gesture
      }
    }
  }

  /** Light crisp click for buttons, orbs, and tabs */
  tap(): void {
    this.trigger('tap', 10);
  }

  /** Ultra-light detent tick for crossing fan wedges or stepping quantity 1..N */
  tick(): void {
    const now = performance.now();
    if (now - this.lastTickTime < 28) return;
    this.lastTickTime = now;
    this.trigger('tick', 6);
  }

  /** Distinct double-pulse when 150ms wedge hover locks in or tower orb highlights */
  lock(): void {
    this.trigger('lock', [10, 18, 12]);
  }

  /** Firm thud when snapping to outer WHOLE MAP rim or returning to Home Base */
  snapHeavy(): void {
    this.trigger('heavy', 26);
  }

  /** Rewarding confirm pulse for saving groups, placing buildings, or finishing steps */
  confirm(): void {
    this.trigger('confirm', [12, 22, 16]);
  }

  /** Subtle double-buzz for blocked placement or insufficient resources */
  warn(): void {
    this.trigger('warn', [22, 28, 22]);
  }
}

export const haptics = new HapticsEngine();
