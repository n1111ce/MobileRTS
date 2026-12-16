import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const ROOT = process.cwd();
const DIST_DIR = path.join(ROOT, 'dist');
const OTA_DIR = path.join(ROOT, 'ota');
const PRIV_KEY_PATH = '/home/antigravity/.mobilerts-ota-private.pem';

const manifestSrc = fs.readFileSync(path.join(ROOT, 'src/ota/manifest.ts'), 'utf8');
const versionMatch = manifestSrc.match(/export const APP_VERSION = '([^']+)'/);
const apiMatch = manifestSrc.match(/export const ENGINE_API_VERSION = (\d+)/);

if (!versionMatch || !apiMatch) {
  throw new Error('Could not parse APP_VERSION or ENGINE_API_VERSION from src/ota/manifest.ts');
}

const bundleVersion = versionMatch[1];
const engineApi = Number(apiMatch[1]);

if (!fs.existsSync(DIST_DIR)) {
  throw new Error('dist/ not found — run npm run build first');
}

fs.mkdirSync(OTA_DIR, { recursive: true });
const zipName = `bundle-${bundleVersion}.zip`;
const zipPath = path.join(OTA_DIR, zipName);
if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);

// Zip dist/ contents cleanly using python3 zipfile (deterministic, no external zip binary required)
execSync(
  `python3 -c "import os, zipfile; z=zipfile.ZipFile('${zipPath}','w',zipfile.ZIP_DEFLATED); [z.write(os.path.join(r,f), os.path.relpath(os.path.join(r,f), '${DIST_DIR}')) for r,_,fs in os.walk('${DIST_DIR}') for f in sorted(fs)]; z.close()"`,
  { stdio: 'inherit' }
);

const zipBytes = fs.readFileSync(zipPath);
const sha256 = crypto.createHash('sha256').update(zipBytes).digest('hex');

const privKey = crypto.createPrivateKey(fs.readFileSync(PRIV_KEY_PATH));
const canonical = Buffer.from(`${bundleVersion}|${engineApi}|${engineApi}|${sha256}`, 'utf8');
const signatureBase64 = crypto.sign(null, canonical, privKey).toString('base64');

const manifest = {
  bundleVersion,
  minEngineApiVersion: engineApi,
  maxEngineApiVersion: engineApi,
  publishedAt: new Date().toISOString(),
  sha256,
  signatureBase64,
  bundleUrl: `https://raw.githubusercontent.com/n1111ce/MobileRTS/main/ota/${zipName}`,
  releaseNotes: `StarFront RTS v${bundleVersion} signed OTA bundle`,
};

fs.writeFileSync(path.join(OTA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(`Built signed OTA bundle: ota/${zipName} (${(zipBytes.length / 1024).toFixed(1)} KB)`);
console.log(`SHA-256: ${sha256}`);
console.log(`Manifest written to ota/manifest.json`);
