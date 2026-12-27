import { fileURLToPath, URL } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      {
        find: /^blake3-wasm(\/.*)?$/,
        replacement: fileURLToPath(
          new URL('../../packages/engine-wasm/src/blake3-disabled.ts', import.meta.url),
        ),
      },
    ],
  },
  test: {
    environment: 'jsdom',
    passWithNoTests: true,
    exclude: [...configDefaults.exclude, 'e2e/**'],
  },
});
