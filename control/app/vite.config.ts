// Vite serves the control app independently while reusing the repository's React and Tailwind packages.
/// <reference types="vitest/config" />
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const appRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: appRoot,
  publicDir: path.resolve(appRoot, '../../public'),
  plugins: [react()],
  // Sample mode runs the control chain on PGlite in the page; its WebAssembly bundle must not be pre-bundled.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  server: {
    port: Number(process.env.PORT) || 5201,
  },
  resolve: {
    alias: {
      '@': path.resolve(appRoot, '../../src'),
    },
    dedupe: ['react', 'react-dom'],
  },
});
