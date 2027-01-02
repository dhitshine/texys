import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(__dirname, '..');
const specPath = resolve(__dirname, 'texys.spec.ts');
const resultsDir = resolve(webDir, 'fuzz-results');
const bombadilBin = resolve(webDir, 'node_modules', '.bin', 'bombadil');
const viteBin = resolve(webDir, 'node_modules', '.bin', 'vite');

const VALUE_FLAGS = new Set([
  '--time-limit',
  '--time-limit-run',
  '--route',
  '--port',
  '--chrome-variant',
  '--output-path',
]);

function readFlagValue(argv, index) {
  const arg = argv[index];
  const eqIdx = arg.indexOf('=');
  if (eqIdx !== -1) {
    const flag = arg.slice(0, eqIdx);
    const value = arg.slice(eqIdx + 1);
    if (!VALUE_FLAGS.has(flag)) return null;
    if (!value) {
      throw new Error(`Missing value for ${flag}`);
    }
    return { flag, value, nextIndex: index };
  }
  if (!VALUE_FLAGS.has(arg)) return null;
  const next = argv[index + 1];
  if (next === undefined || next.startsWith('--')) {
    throw new Error(`Missing value for ${arg}`);
  }
  return { flag: arg, value: next, nextIndex: index + 1 };
}

function parsePort(raw) {
  if (!/^\d+$/.test(raw)) {
    throw new Error(`Invalid --port value "${raw}": expected an integer between 1 and 65535`);
  }
  const port = Number.parseInt(raw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid --port value "${raw}": expected an integer between 1 and 65535`);
  }
  return port;
}

function parseArgs(argv) {
  const opts = {
    mode: 'test',
    timeLimit: '45s',
    timeLimitRun: '45s',
    route: '/',
    port: 4174,
    headless: true,
    noSandbox: Boolean(process.env.CI),
    noScreenshots: false,
    skipBuild: false,
    chromeVariant: undefined,
    outputPath: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--fuzz') {
      opts.mode = 'fuzz';
      continue;
    }
    if (arg === '--headed') {
      opts.headless = false;
      continue;
    }
    if (arg === '--headless') {
      opts.headless = true;
      continue;
    }
    if (arg === '--no-sandbox') {
      opts.noSandbox = true;
      continue;
    }
    if (arg === '--no-screenshots') {
      opts.noScreenshots = true;
      continue;
    }
    if (arg === '--skip-build') {
      opts.skipBuild = true;
      continue;
    }

    const parsed = readFlagValue(argv, i);
    if (!parsed) {
      throw new Error(`Unknown option: ${arg}`);
    }
    i = parsed.nextIndex;

    switch (parsed.flag) {
      case '--time-limit':
        opts.timeLimit = parsed.value;
        break;
      case '--time-limit-run':
        opts.timeLimitRun = parsed.value;
        break;
      case '--route':
        opts.route = parsed.value;
        break;
      case '--port':
        opts.port = parsePort(parsed.value);
        break;
      case '--chrome-variant':
        opts.chromeVariant = parsed.value;
        break;
      case '--output-path':
        opts.outputPath = parsed.value;
        break;
    }
  }

  return opts;
}

function runCommand(cmd, args, cwd, extraEnv = undefined) {
  return new Promise((resolveExit, reject) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: 'inherit',
      env: extraEnv ? { ...process.env, ...extraEnv } : process.env,
    });
    child.on('error', reject);
    child.on('close', (code) => resolveExit(code ?? 1));
  });
}

async function resolveChromeExecutable() {
  if (process.env.CHROME && existsSync(process.env.CHROME)) {
    return process.env.CHROME;
  }
  const systemCandidates = [
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/opt/google/chrome/chrome',
  ];
  for (const candidate of systemCandidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  try {
    const { chromium } = await import('@playwright/test');
    const playwrightChrome = chromium.executablePath();
    if (playwrightChrome && existsSync(playwrightChrome)) {
      return playwrightChrome;
    }
  } catch {
    // Fall through to Bombadil's default PATH lookup.
  }
  return undefined;
}

async function waitForServer(url, getServerExit, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const exitInfo = getServerExit();
    if (exitInfo) {
      const detail = exitInfo.stderr.trim();
      throw new Error(
        `Vite preview server exited early (code=${exitInfo.code}, signal=${exitInfo.signal})${detail ? `:\n${detail}` : ''}`,
      );
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Preview server is still starting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for Vite preview server at ${url}`);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!opts.skipBuild) {
    const buildCode = await runCommand(
      process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm',
      ['run', 'build'],
      webDir,
    );
    if (buildCode !== 0) {
      process.exit(buildCode);
    }
  }

  mkdirSync(resultsDir, { recursive: true });
  const traceFile = opts.outputPath ?? resolve(resultsDir, `texys-${opts.mode}-${Date.now()}.bin`);
  const origin = `http://127.0.0.1:${opts.port}`;
  const normalizedRoute = opts.route.startsWith('/') ? opts.route : `/${opts.route}`;
  const targetUrl = `${origin}${normalizedRoute}`;

  const server = spawn(
    viteBin,
    ['preview', '--host', '127.0.0.1', '--port', String(opts.port), '--strictPort'],
    { cwd: webDir, stdio: ['ignore', 'ignore', 'pipe'] },
  );

  let serverExit = null;
  let stderrTail = '';
  server.stderr?.on('data', (chunk) => {
    const text = chunk.toString();
    stderrTail = (stderrTail + text).slice(-4096);
    process.stderr.write(text);
  });
  server.on('error', (error) => {
    serverExit = { code: null, signal: null, stderr: error.message };
  });
  server.on('exit', (code, signal) => {
    serverExit = { code, signal, stderr: stderrTail };
  });

  const cleanup = () => {
    if (!serverExit) {
      server.kill('SIGTERM');
    }
  };
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    await waitForServer(origin, () => serverExit);

    const bombadilArgs = ['browser', opts.mode];
    if (opts.headless && !opts.chromeVariant) {
      bombadilArgs.push('--headless');
    }
    if (opts.chromeVariant) {
      bombadilArgs.push('--chrome-variant', opts.chromeVariant);
    }
    if (opts.noSandbox) {
      bombadilArgs.push('--no-sandbox');
    }
    if (opts.noScreenshots) {
      bombadilArgs.push('--no-screenshots');
    }

    bombadilArgs.push(
      '--width',
      '1440',
      '--height',
      '900',
      '--exit-on-violation',
      '--output-path',
      traceFile,
    );

    if (opts.mode === 'fuzz') {
      bombadilArgs.push('--time-limit-fuzz', opts.timeLimit, '--time-limit-run', opts.timeLimitRun);
    } else {
      bombadilArgs.push('--time-limit', opts.timeLimit);
    }

    bombadilArgs.push(targetUrl, specPath);

    const chromePath = await resolveChromeExecutable();
    const exitCode = await runCommand(
      bombadilBin,
      bombadilArgs,
      webDir,
      chromePath ? { CHROME: chromePath } : undefined,
    );
    process.exitCode = exitCode;
  } finally {
    cleanup();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
