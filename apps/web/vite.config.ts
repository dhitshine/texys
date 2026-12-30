import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

const DEFAULT_RUNTIME_ORIGIN = 'https://packages.siglum.org';
const DEFAULT_TEXAM_BASE_PATH = '/texam/';
const RUNTIME_URL_ENV_KEYS = [
  'VITE_TEXYS_TEXAM_URL',
  'VITE_TEXYS_RUNTIME_URL',
  'VITE_TEXYS_BUNDLES_URL',
  'VITE_TEXYS_CTAN_PROXY_URL',
  'VITE_TEXYS_XZWASM_URL',
] as const;

function resolveTexamBasePath(env: Record<string, string>): string | null {
  const raw = env.VITE_TEXYS_TEXAM_URL?.trim();
  if (!raw) return DEFAULT_TEXAM_BASE_PATH;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return null;
    }
  } catch {
    // Relative path served same-origin.
  }
  const normalized = new URL(raw, 'http://localhost').pathname;
  const withTrailing = normalized.endsWith('/') ? normalized : `${normalized}/`;
  return withTrailing === '/' ? null : withTrailing;
}

function resolveRuntimeOrigins(env: Record<string, string>): string[] {
  const origins = new Set<string>([DEFAULT_RUNTIME_ORIGIN]);
  for (const key of RUNTIME_URL_ENV_KEYS) {
    const raw = env[key]?.trim();
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === 'http:' || url.protocol === 'https:') {
        origins.add(url.origin);
      }
    } catch {
      // Ignore malformed optional URLs; runtime resolution reports configuration errors itself.
    }
  }
  return [...origins].sort();
}

function texysServiceWorkerPlugin(): Plugin {
  let root = '';
  let mode = 'production';

  return {
    name: 'texys-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      mode = config.mode;
    },
    generateBundle(_options, bundle) {
      const htmlAsset = bundle['index.html'];
      const html = htmlAsset?.type === 'asset' ? String(htmlAsset.source) : '';
      const allAssetUrls = new Set<string>();
      for (const fileName of Object.keys(bundle)) {
        if (fileName.startsWith('assets/')) {
          allAssetUrls.add(`/${fileName}`);
        }
      }

      const precacheUrls = new Set<string>(['/index.html']);
      for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
        precacheUrls.add(match[1]);
      }
      if (precacheUrls.size === 1) {
        for (const [fileName, output] of Object.entries(bundle)) {
          if (output.type === 'chunk' && output.isEntry) {
            precacheUrls.add(`/${fileName}`);
          } else if (output.type === 'asset' && fileName.endsWith('.css')) {
            precacheUrls.add(`/${fileName}`);
          }
        }
      }

      const template = readFileSync(resolve(root, 'sw.template.js'), 'utf8');
      const texysEnv = loadEnv(mode, root, 'VITE_TEXYS_');
      const runtimeOrigins = resolveRuntimeOrigins(texysEnv);
      const texamBasePath = resolveTexamBasePath(texysEnv);
      const texamManifestPath = resolve(root, 'public/texam/manifest.json');
      const texamManifestBytes = existsSync(texamManifestPath)
        ? readFileSync(texamManifestPath)
        : '';
      const swVersion = createHash('sha256')
        .update(html)
        .update(template)
        .update(JSON.stringify(runtimeOrigins))
        .update(JSON.stringify(texamBasePath))
        .update(texamManifestBytes)
        .update(JSON.stringify([...allAssetUrls]))
        .digest('hex')
        .slice(0, 12);

      const source = template
        .replace('__TEXYS_PRECACHE_URLS__', JSON.stringify([...precacheUrls]))
        .replace('__TEXYS_ALL_ASSET_URLS__', JSON.stringify([...allAssetUrls]))
        .replace('__TEXYS_RUNTIME_ORIGINS__', JSON.stringify(runtimeOrigins))
        .replace('__TEXYS_TEXAM_BASE_PATH__', JSON.stringify(texamBasePath))
        .replace('__TEXYS_SW_VERSION__', JSON.stringify(swVersion));

      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), texysServiceWorkerPlugin()],
  resolve: {
    alias: [
      {
        find: '@',
        replacement: fileURLToPath(new URL('./src', import.meta.url)),
      },
      {
        find: /^blake3-wasm(\/.*)?$/,
        replacement: fileURLToPath(
          new URL('../../packages/engine-wasm/src/blake3-disabled.ts', import.meta.url),
        ),
      },
    ],
  },
  worker: {
    format: 'es',
  },
});
