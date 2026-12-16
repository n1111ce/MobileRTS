import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  APP_VERSION,
  compareSemver,
  isEngineCompatible,
  OTA_MANIFEST_URL,
  verifyOtaBundle,
  type OtaBundleManifest,
} from './manifest';

interface OtaUpdaterPluginInterface {
  getActiveVersion(): Promise<{ isOta: boolean; version: string }>;
  confirmBoot(): Promise<{ confirmed: boolean }>;
  resetToBuiltin(): Promise<{ reset: boolean }>;
  installBundle(options: {
    version: string;
    zipBase64: string;
    expectedSha256: string;
  }): Promise<{ installed: boolean; version: string }>;
}

const OtaUpdater = registerPlugin<OtaUpdaterPluginInterface>('OtaUpdater');

export interface OtaStatusInfo {
  state: 'idle' | 'checking' | 'up_to_date' | 'downloading' | 'installing' | 'error';
  message: string;
  currentVersion: string;
  remoteVersion?: string;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Call once the app renders cleanly so MainActivity clears its crash-rollback guard.
 */
export async function confirmOtaBoot(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await OtaUpdater.confirmBoot();
  } catch {
    // Non-fatal on web or if plugin unavailable
  }
}

/**
 * Checks GitHub for a newer signed OTA bundle, verifies SHA-256 + Ed25519 signature,
 * and live-installs it on Android without requiring an APK reinstall.
 */
export async function checkAndApplyOtaUpdate(
  onStatus: (info: OtaStatusInfo) => void
): Promise<OtaStatusInfo> {
  const emit = (state: OtaStatusInfo['state'], message: string, remoteVersion?: string) => {
    const info: OtaStatusInfo = { state, message, currentVersion: APP_VERSION, remoteVersion };
    onStatus(info);
    return info;
  };

  emit('checking', `v${APP_VERSION} • Checking OTA...`);

  try {
    const res = await fetch(`${OTA_MANIFEST_URL}?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) {
      return emit('up_to_date', `v${APP_VERSION} • Up to date (offline)`);
    }
    const manifest = (await res.json()) as OtaBundleManifest;

    if (!isEngineCompatible(manifest)) {
      return emit(
        'error',
        `v${APP_VERSION} • Update v${manifest.bundleVersion} requires new APK`,
        manifest.bundleVersion
      );
    }

    if (compareSemver(manifest.bundleVersion, APP_VERSION) <= 0) {
      return emit('up_to_date', `v${APP_VERSION} • OTA Up to Date ✓`, manifest.bundleVersion);
    }

    emit('downloading', `Downloading OTA v${manifest.bundleVersion}...`, manifest.bundleVersion);
    const zipRes = await fetch(`${manifest.bundleUrl}?t=${Date.now()}`, { cache: 'no-store' });
    if (!zipRes.ok) {
      return emit('error', `OTA download failed (${zipRes.status})`, manifest.bundleVersion);
    }
    const zipBuf = await zipRes.arrayBuffer();

    const verification = await verifyOtaBundle(manifest, zipBuf);
    if (!verification.valid) {
      return emit(
        'error',
        `OTA blocked: ${verification.reason ?? 'Invalid signature'}`,
        manifest.bundleVersion
      );
    }

    if (!Capacitor.isNativePlatform()) {
      return emit(
        'up_to_date',
        `v${manifest.bundleVersion} verified! Reload browser to update.`,
        manifest.bundleVersion
      );
    }

    emit('installing', `Installing signed OTA v${manifest.bundleVersion}...`, manifest.bundleVersion);
    await OtaUpdater.installBundle({
      version: manifest.bundleVersion,
      zipBase64: arrayBufferToBase64(zipBuf),
      expectedSha256: manifest.sha256,
    });
    return emit('installing', `Reloading into v${manifest.bundleVersion}...`, manifest.bundleVersion);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network unavailable';
    return emit('up_to_date', `v${APP_VERSION} • Offline (${msg.slice(0, 28)})`);
  }
}
