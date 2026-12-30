# Self-Hosting TeXys

**TeXys** builds into a purely static SPA (`apps/web/dist`) with zero server-side compilation compute and no `SharedArrayBuffer` / COOP / COEP header requirements.

## Environment Variables (`VITE_TEXYS_*`)

All runtime, bundle, WASM, and CTAN proxy URLs are configured in `packages/engine-wasm/src/runtime-config.ts` and embedded by Vite at build time:

| Variable | Type | Default | Description |
| --- | --- | --- | --- |
| `VITE_TEXYS_TEXAM_URL` | URL string | `/texam` (same-origin) | Base URL for the TeXam `manifest.json`, split `.wasm`/`.mjs` engines, and base `.fmt` files. When set to an external `http(s)` origin, `scripts/fetch-texam.mjs` skips downloading local assets. |
| `VITE_TEXYS_RUNTIME_URL` | URL string | Siglum public service (`https://packages.siglum.org`) | Base URL passed to `@siglum/engine`'s `resolveRuntime({ baseUrl })` and used to derive the pinned `<base>/releases/<macroSnapshotId>/bundles` default. |
| `VITE_TEXYS_BUNDLES_URL` | URL string | `<runtimeBase>/releases/<macroSnapshotId>/bundles` | Overrides the lazy TeX Live bundle base URL pinned from TeXam's `manifest.provenance.macroSnapshotId`. |
| `VITE_TEXYS_CTAN_PROXY_URL` | URL string | From runtime discovery | Overrides the on-demand CTAN package proxy endpoint. |
| `VITE_TEXYS_XZWASM_URL` | URL string | From runtime discovery | Overrides the `xz` WASM decompressor URL used for CTAN package extraction. |
| `VITE_TEXYS_DISABLE_CTAN` | Boolean (`true`/`1` or `false`/`0`) | `false` | Explicitly disables CTAN proxy lookups by setting `ctanProxyUrl` to `null`. |
| `VITE_TEXYS_REPO_URL` | `http(s)` URL string or `none` | `https://github.com/dhitshine/texys` | Repository URL for the landing page and editor toolbar GitHub buttons, plus the default self-hosting guide link (`<repo>/blob/main/docs/self-hosting.md`). Set to `none` or `false` to hide repository links in private deployments. |
| `VITE_TEXYS_SELF_HOST_URL` | `http(s)` URL string or `none` | `<VITE_TEXYS_REPO_URL>/blob/main/docs/self-hosting.md` | Optional override for the landing page footer **Self-Hosting Guide** link. When disabled (`none`) or when `VITE_TEXYS_REPO_URL=none`, the footer displays an inline `docs/self-hosting.md` reference. |

### Provisioning TeXam Assets (`scripts/fetch-texam.mjs`)

`predev` and `prebuild` run `scripts/fetch-texam.mjs` automatically to populate `apps/web/public/texam/` (gitignored, copied into `apps/web/dist/texam/` by Vite) with the pinned TeXam release (`v0.2.0-tl2026.20260301`):

- **Local verification cache:** If `apps/web/public/texam/manifest.json` matches the pinned release and all 10 binary/JS/format files pass SHA-256 verification, the script exits immediately with no network call.
- **Local TeXam build override:** Set `TEXAM_LOCAL_DIR=/path/to/texam/dist` to copy and SHA-256-verify the 11 required files directly from a local TeXam build.
- **External CDN override:** If `VITE_TEXYS_TEXAM_URL` points to an `http://` or `https://` origin, local download is skipped.

### Runtime Resolution Rules

`resolveTexysRuntime()` always fetches and validates `${VITE_TEXYS_TEXAM_URL}/manifest.json` (`schemaVersion === 1`, all 4 engine modules, both base `.fmt` files, and `provenance.macroSnapshotId`), then resolves bundle/CTAN metadata in two modes:

1. **Direct static override (no discovery request):** If `VITE_TEXYS_RUNTIME_URL` is **unset** and both `VITE_TEXYS_BUNDLES_URL` and `VITE_TEXYS_XZWASM_URL` are provided, **TeXys** skips Siglum runtime discovery completely and derives a deterministic `releaseId` (`texam-<release>-custom-<12-char-sha256>`). Changing any URL or TeXam release automatically invalidates cached `.fmt` entries because every cache key includes `runtimeKey`.
2. **Discovery + pinned snapshot:** Otherwise, `@siglum/engine`'s `resolveRuntime()` fetches CTAN proxy and `xzwasm.js` metadata from `VITE_TEXYS_RUNTIME_URL` (or `https://packages.siglum.org` when unset), while `bundlesUrl` defaults to `<runtimeBase>/releases/<macroSnapshotId>/bundles` unless `VITE_TEXYS_BUNDLES_URL` overrides it.

In both modes, setting `VITE_TEXYS_DISABLE_CTAN=true` (or `1`) forces `ctanProxyUrl: null`.

### Example `.env.production`

```dotenv
VITE_TEXYS_TEXAM_URL=/texam
VITE_TEXYS_RUNTIME_URL=https://tex-runtime.example.com
VITE_TEXYS_BUNDLES_URL=https://tex-runtime.example.com/bundles
VITE_TEXYS_CTAN_PROXY_URL=https://ctan-proxy.example.com
VITE_TEXYS_XZWASM_URL=https://tex-runtime.example.com/xz.wasm
VITE_TEXYS_DISABLE_CTAN=false
```

## Static-Only / Air-Gapped Mode

To run without any outbound CTAN proxy requests (for internal networks or strictly bundled deployments):

```dotenv
VITE_TEXYS_TEXAM_URL=/texam
VITE_TEXYS_BUNDLES_URL=https://assets.internal.example/texlive/bundles
VITE_TEXYS_XZWASM_URL=https://assets.internal.example/texlive/xz.wasm
VITE_TEXYS_DISABLE_CTAN=true
```

Then build the app:

```bash
pnpm install
pnpm build
```

All packages available in your self-hosted TeX Live 2026 bundles will load lazily on demand; missing CTAN packages will not trigger external requests. Once fetched in a browser session, bundles and compiled `.fmt` snapshots are cached locally inside the worker (OPFS with IndexedDB fallback, 250 MB LRU cap for `.fmt` storage).

## Hosting the Runtime Archive & CTAN Proxy

**TeXys** does not duplicate a CTAN proxy server inside this repository. To self-host the TeX Live 2026 WASM binary, lazy bundles, and standalone Bun CTAN proxy, follow Siglum's MIT-licensed self-hosting stack:

- **Repository:** <https://github.com/SiglumProject/siglum>
- **Self-hosting docs:** `docs/self-hosting.md` and `docs/ctan-proxy.md` in the `SiglumProject/siglum` repository

Key hosting requirements for your runtime origin:

- Serve `.wasm` files with `Content-Type: application/wasm`.
- Support HTTP byte-range requests (`Accept-Ranges: bytes`) for lazy bundle reads and range-request coalescing.
- Enable CORS headers (`Access-Control-Allow-Origin` and `Access-Control-Expose-Headers: Content-Range, Content-Length, Accept-Ranges`) if the runtime origin differs from the app origin.
- Use immutable cache headers for versioned release paths so browsers and CDNs cache bundles aggressively.

## Offline Reload (Service Worker)

Production builds emit `/sw.js` at the site root. It precaches the landing shell (`index.html` + entry JS/CSS), warms all built assets when `/editor` is opened, and caches all 4 TeXam engine modules (`.wasm` + `.mjs`), both base `.fmt` files, `manifest.json`, and Siglum JSON manifests inside `texys-runtime-v1`. Siglum `.data.gz` bundles and CTAN packages stay on-demand in OPFS / IndexedDB.

- Service workers require HTTPS or `localhost`.
- Serve `/sw.js` with `Cache-Control: no-cache` so deploy updates are discovered promptly.
- Upgrading `apps/web/public/texam/manifest.json` rotates `SW_VERSION`, activating eviction of stale same-origin `/texam/*` entries in `texys-runtime-v1`.
- TeXam requires WebAssembly tail-call support (Chrome 112+, Firefox 121+, Edge 112+, or Safari 18.2+).

## Optional WebDAV Sync (BYOS)

TeXys includes optional bring-your-own-storage WebDAV sync (compatible with Nextcloud and standard WebDAV servers) with no TeXys backend service. Sync is off by default and connects directly from the user's browser to their configured WebDAV folder (`texys-sync/index.json` and `texys-sync/<projectId>/...`).

Requirements for the WebDAV server:

- **HTTPS:** Serve the WebDAV endpoint over HTTPS so Basic Auth headers are protected in transit.
- **CORS & WebDAV methods:** Because requests originate directly from the TeXys browser origin, the WebDAV server (or its reverse proxy) must respond to CORS preflight (`OPTIONS`) and allow the TeXys origin with:
  - `Access-Control-Allow-Origin`: your TeXys origin
  - `Access-Control-Allow-Headers`: `Authorization, Content-Type`
  - `Access-Control-Allow-Methods`: `OPTIONS, GET, PUT, DELETE, MKCOL, PROPFIND`
- **Dedicated app password:** TeXys stores WebDAV credentials in browser `localStorage` (`texys-webdav-config-v1`) on the user's device. Users should generate a revocable Nextcloud/WebDAV app password rather than entering their main account password.

## Optional GitHub Repository Integration

TeXys supports optional per-project GitHub repository binding (Import, Link, Pull, Push, and Switch/Create Branch) directly from the browser with no OAuth backend or server proxy:

- **Direct browser CORS:** Authenticated operations call `https://api.github.com` directly using the user's Personal Access Token (PAT); unauthenticated public repository imports read file blobs from `https://raw.githubusercontent.com` via header-free simple CORS `GET` requests.
- **Credentials & permissions:** PATs are stored locally in browser `localStorage` (`texys-github-config-v1`), and per-project repository bindings live in IndexedDB (`texys-github-bindings-v1`). The GitHub Connection panel includes an inline setup guide with direct links to create a **Fine-grained PAT** (`Contents: Read and write` scoped to selected repositories; single personal account or one organization) or a **Classic PAT** (`repo` scope across personal and organization repositories).
- **WebDAV coexistence:** Projects bound to GitHub are automatically excluded from WebDAV sync so the two remotes never conflict or tombstone each other.
- **Air-gapped deployments:** GitHub integration is opt-in and makes zero outbound requests unless a user explicitly connects a PAT or imports/syncs a GitHub repository.

## Deploying `apps/web/dist` (SPA Fallback)

**TeXys** serves three client-side routes: `/` (landing page), `/projects` (project management dashboard), and `/editor` (IDE). Configure your static host to fall back to `/index.html` with HTTP `200` for unknown paths. No COOP/COEP headers are required.

### Cloudflare Pages

Add `apps/web/public/_redirects` before building (or upload `_redirects` inside `dist/`):

```text
/* /index.html 200
```

- **Build command:** `pnpm build`
- **Build output directory:** `apps/web/dist`

### Vercel

Add `vercel.json` at the repository root:

```json
{
  "buildCommand": "pnpm build",
  "outputDirectory": "apps/web/dist",
  "rewrites": [
    { "source": "/((?!assets/).*)", "destination": "/index.html" }
  ]
}
```

### GitHub Pages

For custom-domain or user/org root sites (`https://texys.example.com` or `https://<user>.github.io/`), copy `index.html` to `404.html` so direct visits to `/editor` serve the SPA shell:

```bash
pnpm build
cp apps/web/dist/index.html apps/web/dist/404.html
```

*Note: Client-side routing in `apps/web/src/router.tsx` matches root-relative `/` and `/editor` paths directly. Deploying under a subpath (`/<repo>/`) requires adding base-path stripping/prefixing in `apps/web/src/router.tsx` alongside Vite's `--base=/<repo>/` flag.*

### Nginx

```nginx
server {
  listen 80;
  server_name texys.example.com;
  root /var/www/texys/dist;
  index index.html;

  location / {
    try_files $uri $uri/ /index.html;
  }
}
```

## Runtime Security & Resource Limits

- All TeX executions run inside an isolated Web Worker using Emscripten MEMFS with `--no-shell-escape`, `--interaction=nonstopmode`, `--file-line-error`, `--halt-on-error`, and `--synctex=-1`.
- Worker `.fmt` cache limits: max **2** hot `.fmt` entries in L1 RAM (LRU) and **250 MB** (LRU) in worker-side OPFS L2 storage (IndexedDB fallback).
- Compiler scheduling limits: **350 ms** auto-compile debounce, single coalesced `pendingRequest` slot, max **3** TeX passes per compile, and **20 s** stuck-compile cancellation safeguard.
