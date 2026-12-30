import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

export const PINNED_RELEASE = 'v0.2.0-tl2026.20260301';
export const PINNED_TARBALL_URL =
  'https://github.com/dhitshine/texam/releases/download/v0.2.0-tl2026.20260301/texam-v0.2.0-tl2026.20260301.tar.gz';
export const PINNED_TARBALL_SHA256 =
  '125b7e48bb07a4c96d54e82a8a7ae21cfa1cfa308c6e1a3f97b2d9ead8e1410f';

const ENGINE_MODULES = ['pdftex', 'xetex', 'xdvipdfmx', 'bibtex8'];
const FORMAT_NAMES = ['pdflatex', 'xelatex'];

export const REQUIRED_FILES = [
  'manifest.json',
  'pdftex.wasm',
  'pdftex.mjs',
  'xetex.wasm',
  'xetex.mjs',
  'xdvipdfmx.wasm',
  'xdvipdfmx.mjs',
  'bibtex8.wasm',
  'bibtex8.mjs',
  'formats/pdflatex.fmt',
  'formats/xelatex.fmt',
];

const DEFAULT_TARGET_DIR = fileURLToPath(new URL('../apps/web/public/texam', import.meta.url));

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function isExternalHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function readManifestJson(dir) {
  const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveContainedFile(dir, relPath) {
  const baseDir = path.resolve(dir);
  const fullPath = path.resolve(baseDir, relPath);
  if (!fullPath.startsWith(`${baseDir}${path.sep}`)) {
    return null;
  }
  try {
    if (!fs.statSync(fullPath).isFile()) return null;
  } catch {
    return null;
  }
  return fullPath;
}

function verifyFileEntry(dir, entry) {
  if (!entry || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
    return false;
  }
  const fullPath = resolveContainedFile(dir, entry.path);
  if (!fullPath) return false;
  const bytes = fs.readFileSync(fullPath);
  if (bytes.byteLength === 0) return false;
  return sha256Hex(bytes) === entry.sha256.toLowerCase();
}

function verifyFormatEntry(dir, entry, requireGzip) {
  if (!entry || typeof entry.path !== 'string' || typeof entry.sha256 !== 'string') {
    return false;
  }
  const isGzip = entry.path.endsWith('.gz');
  if (requireGzip && !isGzip) return false;
  const fullPath = resolveContainedFile(dir, entry.path);
  if (!fullPath) return false;
  const raw = fs.readFileSync(fullPath);
  if (raw.byteLength === 0) return false;
  if (!isGzip) {
    return sha256Hex(raw) === entry.sha256.toLowerCase();
  }
  if (typeof entry.gzipSha256 === 'string' && sha256Hex(raw) !== entry.gzipSha256.toLowerCase()) {
    return false;
  }
  try {
    const decoded = zlib.gunzipSync(raw);
    return decoded.byteLength > 0 && sha256Hex(decoded) === entry.sha256.toLowerCase();
  } catch {
    return false;
  }
}

function validateManifestDir(targetDir, expectedRelease, requireGzipFormats) {
  const manifest = readManifestJson(targetDir);
  if (manifest?.schemaVersion !== 1) return false;
  if (expectedRelease !== null && manifest.release !== expectedRelease) return false;
  if (!manifest.modules || !manifest.formats) return false;

  for (const modName of ENGINE_MODULES) {
    const mod = manifest.modules[modName];
    if (!mod || !verifyFileEntry(targetDir, mod.wasm) || !verifyFileEntry(targetDir, mod.js)) {
      return false;
    }
  }
  for (const fmtName of FORMAT_NAMES) {
    const fmt = manifest.formats[fmtName];
    if (!fmt || !verifyFormatEntry(targetDir, fmt, requireGzipFormats)) return false;
  }
  return true;
}

export function isValidProvisionedDir(targetDir, expectedRelease = PINNED_RELEASE) {
  return validateManifestDir(targetDir, expectedRelease, true);
}

function compressFormatsInPlace(stageDir) {
  const manifestPath = path.join(stageDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const fmtName of FORMAT_NAMES) {
    const entry = manifest.formats[fmtName];
    if (!entry || typeof entry.path !== 'string' || entry.path.endsWith('.gz')) continue;
    const rawPath = resolveContainedFile(stageDir, entry.path);
    if (!rawPath) {
      throw new Error(`Missing base format artifact for compression: ${entry.path}`);
    }
    const rawBytes = fs.readFileSync(rawPath);
    const gzBytes = zlib.gzipSync(rawBytes, { level: 9 });
    const gzRelPath = `${entry.path}.gz`;
    const gzPath = path.join(stageDir, gzRelPath);
    fs.writeFileSync(gzPath, gzBytes);
    fs.chmodSync(gzPath, 0o644);
    fs.unlinkSync(rawPath);
    manifest.formats[fmtName] = {
      ...entry,
      path: gzRelPath,
      gzipBytes: gzBytes.byteLength,
      gzipSha256: sha256Hex(gzBytes),
    };
  }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  fs.chmodSync(manifestPath, 0o644);
}

function stageRequiredFiles(srcDir, stageDir) {
  fs.chmodSync(stageDir, 0o755);
  for (const relPath of REQUIRED_FILES) {
    const src = path.join(srcDir, relPath);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing required TeXam artifact: ${relPath} (in ${srcDir})`);
    }
    const dest = path.join(stageDir, relPath);
    const parent = path.dirname(dest);
    fs.mkdirSync(parent, { recursive: true, mode: 0o755 });
    fs.chmodSync(parent, 0o755);
    fs.copyFileSync(src, dest);
    fs.chmodSync(dest, 0o644);
  }
}

function atomicSwapDir(stageDir, targetDir) {
  const parentDir = path.dirname(targetDir);
  fs.mkdirSync(parentDir, { recursive: true });
  const backupDir = `${targetDir}.bak-${process.pid}-${Date.now()}`;
  const hadTarget = fs.existsSync(targetDir);

  if (hadTarget) {
    fs.renameSync(targetDir, backupDir);
  }
  try {
    fs.renameSync(stageDir, targetDir);
  } catch (err) {
    if (hadTarget && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
      fs.renameSync(backupDir, targetDir);
    }
    throw err;
  }
  if (fs.existsSync(backupDir)) {
    fs.rmSync(backupDir, { recursive: true, force: true });
  }
}

function findExtractedManifestDir(extractDir) {
  if (fs.existsSync(path.join(extractDir, 'manifest.json'))) {
    return extractDir;
  }
  const entries = fs.readdirSync(extractDir, { withFileTypes: true });
  const dirs = entries.filter((entry) => entry.isDirectory());
  if (dirs.length === 1) {
    const nested = path.join(extractDir, dirs[0].name);
    if (fs.existsSync(path.join(nested, 'manifest.json'))) {
      return nested;
    }
  }
  throw new Error(`Extracted TeXam archive missing manifest.json in ${extractDir}`);
}

async function defaultFetchTarball(url, env) {
  const headers = {};
  const token = env.GITHUB_TOKEN?.trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, { headers });
  if (!res.ok) {
    throw new Error(`Failed to download TeXam archive (${res.status} ${res.statusText}): ${url}`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

export async function provisionTexam(options = {}) {
  const targetDir = path.resolve(options.targetDir ?? DEFAULT_TARGET_DIR);
  const env = options.env ?? process.env;
  const release = options.release ?? PINNED_RELEASE;
  const tarballUrl = options.tarballUrl ?? PINNED_TARBALL_URL;
  const expectedTarballSha256 = (options.expectedTarballSha256 ?? PINNED_TARBALL_SHA256)
    .trim()
    .toLowerCase();
  const fetchTarball = options.fetchTarball ?? ((url) => defaultFetchTarball(url, env));

  if (isExternalHttpUrl(env.VITE_TEXYS_TEXAM_URL)) {
    return { status: 'skipped-external', targetDir };
  }

  const localDir = env.TEXAM_LOCAL_DIR?.trim();
  const parentDir = path.dirname(targetDir);
  if (localDir) {
    const resolvedLocal = path.resolve(localDir);
    fs.mkdirSync(parentDir, { recursive: true });
    const stageDir = fs.mkdtempSync(path.join(parentDir, '.texam-stage-'));
    try {
      stageRequiredFiles(resolvedLocal, stageDir);
      if (!validateManifestDir(stageDir, null, false)) {
        throw new Error(
          `TEXAM_LOCAL_DIR failed manifest.json SHA-256 verification: ${resolvedLocal}`,
        );
      }
      compressFormatsInPlace(stageDir);
      if (!isValidProvisionedDir(stageDir, null)) {
        throw new Error(`Compressed TeXam formats failed verification: ${resolvedLocal}`);
      }
      atomicSwapDir(stageDir, targetDir);
      return { status: 'copied-local', targetDir };
    } catch (err) {
      fs.rmSync(stageDir, { recursive: true, force: true });
      throw err;
    }
  }

  if (isValidProvisionedDir(targetDir, release)) {
    return { status: 'up-to-date', targetDir };
  }

  const tarballBytes = await fetchTarball(tarballUrl);
  const actualSha = sha256Hex(tarballBytes);
  if (actualSha !== expectedTarballSha256) {
    throw new Error(
      `TeXam tarball SHA-256 checksum mismatch: expected ${expectedTarballSha256}, got ${actualSha}`,
    );
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'texam-extract-'));
  const tarballPath = path.join(tmpRoot, 'texam.tar.gz');
  const extractDir = path.join(tmpRoot, 'extracted');
  fs.mkdirSync(parentDir, { recursive: true });
  const stageDir = fs.mkdtempSync(path.join(parentDir, '.texam-stage-'));
  try {
    fs.writeFileSync(tarballPath, tarballBytes);
    fs.mkdirSync(extractDir, { recursive: true });
    execFileSync('tar', ['-xzf', tarballPath, '-C', extractDir]);
    const manifestDir = findExtractedManifestDir(extractDir);
    stageRequiredFiles(manifestDir, stageDir);
    if (!validateManifestDir(stageDir, release, false)) {
      throw new Error(`Extracted TeXam artifacts failed manifest.json verification for ${release}`);
    }
    compressFormatsInPlace(stageDir);
    if (!isValidProvisionedDir(stageDir, release)) {
      throw new Error(`Compressed TeXam formats failed verification for ${release}`);
    }
    atomicSwapDir(stageDir, targetDir);
    return { status: 'downloaded', targetDir };
  } catch (err) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw err;
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function runCli() {
  const result = await provisionTexam();
  if (result.status === 'skipped-external') {
    console.log('[fetch-texam] External VITE_TEXYS_TEXAM_URL configured; skipping local download.');
  } else if (result.status === 'up-to-date') {
    console.log(`[fetch-texam] TeXam ${PINNED_RELEASE} already provisioned and verified.`);
  } else if (result.status === 'copied-local') {
    console.log(`[fetch-texam] Copied and verified TeXam artifacts from TEXAM_LOCAL_DIR.`);
  } else {
    console.log(`[fetch-texam] Downloaded and verified TeXam ${PINNED_RELEASE}.`);
  }
}

const isEntryPoint =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isEntryPoint) {
  runCli().catch((err) => {
    console.error(`[fetch-texam] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
