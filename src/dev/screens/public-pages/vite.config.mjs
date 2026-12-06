import { realpathSync } from 'node:fs';
import { PUBLIC_PDF_BASE64 } from './fixturePdfBase64.mjs';
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import appConfig from '../../../../vite.config.ts';
export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('Customer page fixtures are serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  return { ...base, server: { ...base.server, fs: { ...base.server?.fs, allow: [...(base.server?.fs?.allow ?? [fileURLToPath(new URL('../../../../', import.meta.url))]), realpathSync(fileURLToPath(new URL('../../../../node_modules/pdfjs-dist/build', import.meta.url)))] } }, cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-public-pages', import.meta.url)), plugins: [...(base.plugins ?? []), { name: 'private-customer-pages', configureServer(server) { server.middlewares.use((request, response, next) => { if ((request.url ?? '').split('?')[0] === '/fixture/readable-customer.pdf') { response.statusCode = 200; response.setHeader('Content-Type', 'application/pdf'); response.end(Buffer.from(PUBLIC_PDF_BASE64, 'base64')); return; } if (/^\/fixture\//.test(request.url ?? '')) request.url = '/design-standard-public-pages-preview.html' + ((request.url ?? '').includes('?') ? '?' + request.url.split('?')[1] : ''); next(); }); } }] };
});
