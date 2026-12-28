import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
  worker: {
    format: 'es',
  },
});
