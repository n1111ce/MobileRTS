/**
 * Smart Tactile Haptic Feedback Engine.
 *
 * Uses distinct, short vibration patterns so players can physically feel
 * wedge crossings, 150ms dwell locks, quantity ticks, and whole-map outer snaps
 * without taking their eyes off the battlefield.
 */
class HapticsEngine {
  enabled = true;
  private lastTickTime = 0;

  private pulse(pattern: number | number[]): void {
    if (!this.enabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore on browsers that block vibrate before gesture
      }
    }
  }

  /** Light crisp click for buttons, orbs, and tabs */
  tap(): void {
    this.pulse(10);
  }

  /** Ultra-light detent tick for crossing fan wedges or stepping quantity 1..N */
  tick(): void {
    const now = performance.now();
    if (now - this.lastTickTime < 28) return;
    this.lastTickTime = now;
    this.pulse(6);
  }

  /** Distinct double-pulse when 150ms wedge hover locks in for quantity sliding */
  lock(): void {
    this.pulse([10, 18, 12]);
  }

  /** Firm thud when snapping to the outer WHOLE MAP rim or snapping to Home Base */
  snapHeavy(): void {
    this.pulse(26);
  }

  /** Rewarding confirm pulse for saving groups, placing buildings, or finishing tutorial steps */
  confirm(): void {
    this.pulse([12, 22, 16]);
  }

  /** Subtle double-buzz for blocked placement or insufficient resources */
  warn(): void {
    this.pulse([22, 28, 22]);
  }
}

export const haptics = new HapticsEngine();
