/**
 * Signed OTA Bundle Manifest & Integrity Verification Scaffold.
 *
 * Keeps the native Capacitor shell decoupled from rapid gameplay/balance updates:
 * every remote bundle carries a SHA-256 content digest, minimum engine version,
 * and an Ed25519 signature verified via Web Crypto before activation.
 */

export const ENGINE_API_VERSION = 1;
export const BUNDLE_SCHEMA_VERSION = '0.1.0';

export interface OtaBundleManifest {
  bundleVersion: string;
  minEngineApiVersion: number;
  maxEngineApiVersion: number;
  publishedAt: string;
  sha256: string;
  signatureBase64: string;
  bundleUrl: string;
  releaseNotes?: string;
}

export interface OtaVerificationResult {
  valid: boolean;
  reason?: string;
}

export function isEngineCompatible(manifest: OtaBundleManifest): boolean {
  return (
    ENGINE_API_VERSION >= manifest.minEngineApiVersion &&
    ENGINE_API_VERSION <= manifest.maxEngineApiVersion
  );
}

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(hashBuffer);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyOtaBundle(
  manifest: OtaBundleManifest,
  payload: ArrayBuffer,
  publicKeySpkiBase64: string
): Promise<OtaVerificationResult> {
  if (!isEngineCompatible(manifest)) {
    return {
      valid: false,
      reason: `Engine API v${ENGINE_API_VERSION} is outside bundle range [${manifest.minEngineApiVersion}, ${manifest.maxEngineApiVersion}]`,
    };
  }

  const computedHash = await sha256Hex(payload);
  if (computedHash.toLowerCase() !== manifest.sha256.toLowerCase()) {
    return {
      valid: false,
      reason: 'SHA-256 digest mismatch — payload corrupted or tampered',
    };
  }

  try {
    const keyBytes = Uint8Array.from(atob(publicKeySpkiBase64), (c) => c.charCodeAt(0));
    const sigBytes = Uint8Array.from(atob(manifest.signatureBase64), (c) => c.charCodeAt(0));
    const publicKey = await crypto.subtle.importKey(
      'spki',
      keyBytes,
      { name: 'Ed25519' },
      false,
      ['verify']
    );
    const canonical = new TextEncoder().encode(
      `${manifest.bundleVersion}|${manifest.minEngineApiVersion}|${manifest.maxEngineApiVersion}|${manifest.sha256}`
    );
    const ok = await crypto.subtle.verify('Ed25519', publicKey, sigBytes, canonical);
    if (!ok) {
      return { valid: false, reason: 'Ed25519 signature verification failed' };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      reason: `Signature verification error: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
