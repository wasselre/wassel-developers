// Vite serves the control app independently while reusing the repository's React and Tailwind packages.
/// <reference types="vitest/config" />
import { createReadStream, cpSync, existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const appRoot = path.dirname(fileURLToPath(import.meta.url));

// HQ's own icon, manifest and service worker sit beside the repository's shared public files, which every company's app
// also ships; these never go into a company's app.
const hqFiles = path.resolve(appRoot, 'public');
const types: Record<string, string> = { '.png': 'image/png', '.svg': 'image/svg+xml', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json' };
function hqPublic(): Plugin {
  let outDir = '';
  return {
    name: 'hq-public',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = path.join(hqFiles, path.normalize((req.url ?? '').split('?')[0]!));
        if (!file.startsWith(hqFiles + path.sep) || !existsSync(file) || !statSync(file).isFile()) { next(); return; }
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() { cpSync(hqFiles, outDir, { recursive: true }); },
  };
}

export default defineConfig({
  root: appRoot,
  publicDir: path.resolve(appRoot, '../../public'),
  plugins: [react(), hqPublic()],
  // Sample mode runs the control chain on PGlite in the page; its WebAssembly bundle must not be pre-bundled.
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  server: {
    port: Number(process.env.PORT) || 5201,
  },
  resolve: {
    // The shared design-standard components (src/components/ui/standard) read the language from the app's store; HQ
    // gives them a small stand-in so the app's database client never enters the HQ bundle.
    alias: [
      { find: /^@\/stores\/appStore$/, replacement: path.resolve(appRoot, 'src/standardStore.ts') },
      { find: '@', replacement: path.resolve(appRoot, '../../src') },
    ],
    dedupe: ['react', 'react-dom'],
  },
});
