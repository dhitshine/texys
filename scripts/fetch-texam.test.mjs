import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import zlib from 'node:zlib';

import {
  isValidProvisionedDir,
  PINNED_RELEASE,
  provisionTexam,
  REQUIRED_FILES,
} from './fetch-texam.mjs';

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function createTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeSyntheticTexamDist(dir, release = PINNED_RELEASE) {
  fs.mkdirSync(path.join(dir, 'formats'), { recursive: true });

  const makeEntry = (relPath, content) => {
    const buf = Buffer.from(content, 'utf8');
    fs.writeFileSync(path.join(dir, relPath), buf);
    return { path: relPath, bytes: buf.byteLength, sha256: sha256Hex(buf) };
  };

  const modules = {};
  for (const prog of ['pdftex', 'xetex', 'xdvipdfmx', 'bibtex8']) {
    modules[prog] = {
      wasm: makeEntry(`${prog}.wasm`, `wasm:${prog}:${release}`),
      js: makeEntry(`${prog}.mjs`, `export default () => ({ prog: '${prog}' });\n`),
    };
    fs.writeFileSync(path.join(dir, `${prog}.wasm.br`), 'compressed-br');
    fs.writeFileSync(path.join(dir, `${prog}.wasm.gz`), 'compressed-gz');
  }

  const formats = {
    pdflatex: {
      engine: 'pdftex',
      mountPath: '/texlive/texmf-dist/texmf-var/web2c/pdftex/pdflatex.fmt',
      ...makeEntry('formats/pdflatex.fmt', `fmt:pdflatex:${release}`),
    },
    xelatex: {
      engine: 'xetex',
      mountPath: '/texlive/texmf-dist/texmf-var/web2c/xetex/xelatex.fmt',
      ...makeEntry('formats/xelatex.fmt', `fmt:xelatex:${release}`),
    },
  };

  const manifest = {
    schemaVersion: 1,
    release,
    provenance: {
      macroSnapshotId: 'tl2026-0cc2592f50103429',
    },
    modules,
    formats,
  };
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

function writeProvisionedTexamDist(dir, release = PINNED_RELEASE) {
  const manifest = writeSyntheticTexamDist(dir, release);
  for (const fmtName of ['pdflatex', 'xelatex']) {
    const entry = manifest.formats[fmtName];
    const rawPath = path.join(dir, entry.path);
    const rawBytes = fs.readFileSync(rawPath);
    const gzBytes = zlib.gzipSync(rawBytes, { level: 9 });
    const gzRelPath = `${entry.path}.gz`;
    fs.writeFileSync(path.join(dir, gzRelPath), gzBytes);
    fs.unlinkSync(rawPath);
    manifest.formats[fmtName] = {
      ...entry,
      path: gzRelPath,
      gzipBytes: gzBytes.byteLength,
      gzipSha256: sha256Hex(gzBytes),
    };
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

test('skips provisioning when VITE_TEXYS_TEXAM_URL points to an external http(s) origin', async () => {
  const root = createTempDir('texam-fetch-ext-');
  const targetDir = path.join(root, 'public/texam');
  let fetched = false;

  try {
    const res = await provisionTexam({
      targetDir,
      env: { VITE_TEXYS_TEXAM_URL: 'https://cdn.example/texam' },
      fetchTarball: async () => {
        fetched = true;
        return new Uint8Array();
      },
    });
    assert.equal(res.status, 'skipped-external');
    assert.equal(fetched, false);
    assert.equal(fs.existsSync(targetDir), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('provisions from TEXAM_LOCAL_DIR, gzip-compresses base formats, and skips .br/.gz sidecars', async () => {
  const root = createTempDir('texam-fetch-local-');
  const srcDir = path.join(root, 'src-dist');
  const targetDir = path.join(root, 'public/texam');

  try {
    const srcManifest = writeSyntheticTexamDist(srcDir);
    const res = await provisionTexam({
      targetDir,
      env: { TEXAM_LOCAL_DIR: srcDir },
    });
    assert.equal(res.status, 'copied-local');
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), true);

    for (const relPath of REQUIRED_FILES) {
      if (relPath.endsWith('.fmt')) {
        assert.equal(
          fs.existsSync(path.join(targetDir, relPath)),
          false,
          `unexpected raw ${relPath}`,
        );
        assert.equal(
          fs.existsSync(path.join(targetDir, `${relPath}.gz`)),
          true,
          `missing ${relPath}.gz`,
        );
      } else {
        assert.equal(fs.existsSync(path.join(targetDir, relPath)), true, `missing ${relPath}`);
      }
    }
    const provisionedManifest = JSON.parse(
      fs.readFileSync(path.join(targetDir, 'manifest.json'), 'utf8'),
    );
    for (const fmtName of ['pdflatex', 'xelatex']) {
      const entry = provisionedManifest.formats[fmtName];
      assert.equal(entry.path, `formats/${fmtName}.fmt.gz`);
      assert.equal(entry.sha256, srcManifest.formats[fmtName].sha256);
      assert.equal(entry.bytes, srcManifest.formats[fmtName].bytes);
      const gzBytes = fs.readFileSync(path.join(targetDir, entry.path));
      assert.equal(entry.gzipBytes, gzBytes.byteLength);
      assert.equal(entry.gzipSha256, sha256Hex(gzBytes));
      assert.equal(sha256Hex(zlib.gunzipSync(gzBytes)), srcManifest.formats[fmtName].sha256);
    }
    assert.equal(fs.statSync(targetDir).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(targetDir, 'formats')).mode & 0o777, 0o755);
    assert.equal(fs.statSync(path.join(targetDir, 'manifest.json')).mode & 0o777, 0o644);
    assert.equal(fs.statSync(path.join(targetDir, 'formats/pdflatex.fmt.gz')).mode & 0o777, 0o644);
    assert.equal(fs.existsSync(path.join(targetDir, 'pdftex.wasm.br')), false);
    assert.equal(fs.existsSync(path.join(targetDir, 'pdftex.wasm.gz')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('skips download when targetDir already matches pinned release and all SHA-256 digests', async () => {
  const root = createTempDir('texam-fetch-cached-');
  const targetDir = path.join(root, 'public/texam');
  let fetched = false;

  try {
    writeProvisionedTexamDist(targetDir);
    const res = await provisionTexam({
      targetDir,
      env: {},
      fetchTarball: async () => {
        fetched = true;
        return new Uint8Array();
      },
    });
    assert.equal(res.status, 'up-to-date');
    assert.equal(fetched, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('re-provisions atomically when an existing file in targetDir is corrupt, missing, or uncompressed', async () => {
  const root = createTempDir('texam-fetch-corrupt-');
  const srcDir = path.join(root, 'src-dist');
  const targetDir = path.join(root, 'public/texam');

  try {
    writeSyntheticTexamDist(srcDir);
    writeSyntheticTexamDist(targetDir);
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), false);

    writeProvisionedTexamDist(targetDir);
    const wasmPath = path.join(targetDir, 'pdftex.wasm');
    const bytes = fs.readFileSync(wasmPath);
    bytes[0] ^= 0xff;
    fs.writeFileSync(wasmPath, bytes);
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), false);

    const res = await provisionTexam({
      targetDir,
      env: { TEXAM_LOCAL_DIR: srcDir },
    });
    assert.equal(res.status, 'copied-local');
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rejects tarball when SHA-256 does not match expectedTarballSha256 and preserves targetDir', async () => {
  const root = createTempDir('texam-fetch-badsha-');
  const targetDir = path.join(root, 'public/texam');

  try {
    fs.mkdirSync(targetDir, { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'sentinel.txt'), 'keep');

    await assert.rejects(
      () =>
        provisionTexam({
          targetDir,
          env: {},
          expectedTarballSha256: '0'.repeat(64),
          fetchTarball: async () => new Uint8Array(Buffer.from('not-the-right-tarball')),
        }),
      /sha-?256|checksum/i,
    );

    assert.equal(fs.readFileSync(path.join(targetDir, 'sentinel.txt'), 'utf8'), 'keep');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('isValidProvisionedDir returns false on directory collisions and rejects traversal paths', () => {
  const root = createTempDir('texam-fetch-safe-');
  const targetDir = path.join(root, 'public/texam');

  try {
    writeProvisionedTexamDist(targetDir);
    const wasmPath = path.join(targetDir, 'pdftex.wasm');
    fs.unlinkSync(wasmPath);
    fs.mkdirSync(wasmPath);
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), false);

    fs.rmdirSync(wasmPath);
    const outsideFile = path.join(root, 'outside.wasm');
    fs.writeFileSync(outsideFile, 'outside');
    const manifestPath = path.join(targetDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.modules.pdftex.wasm = {
      path: '../../outside.wasm',
      bytes: 7,
      sha256: sha256Hex(Buffer.from('outside')),
    };
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.equal(isValidProvisionedDir(targetDir, PINNED_RELEASE), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
