import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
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
  test: {
    environment: 'jsdom',
    passWithNoTests: true,
    exclude: [...configDefaults.exclude, 'e2e/**', 'fuzz/**'],
  },
});
