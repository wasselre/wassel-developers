import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { PUBLIC_PDF_BASE64 } from './nestedPdfBase64.mjs';
import appConfig from '../../../../vite.config.ts';
export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('Nested inventory fixtures are serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  return { ...base, server: { ...base.server, fs: { ...base.server?.fs, allow: [...(base.server?.fs?.allow ?? [fileURLToPath(new URL('../../../../', import.meta.url))]), realpathSync(fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/build', import.meta.url)))] } }, cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-inventory-nested', import.meta.url)), plugins: [...(base.plugins ?? []), { name: 'private-nested-inventory', configureServer(server) { server.middlewares.use((request, response, next) => { if ((request.url ?? '').split('?')[0] === '/fixture/nested-readable.pdf') { response.setHeader('Content-Type','application/pdf'); response.end(Buffer.from(PUBLIC_PDF_BASE64,'base64')); return; } next(); }); } }] };
});
