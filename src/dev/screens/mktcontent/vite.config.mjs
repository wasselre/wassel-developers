/** Local real-component checks only: the production Vite configuration never loads this. */
import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import appConfig from '../../../../vite.config.ts';

export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('The Content preview is serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  return { ...base, cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-mktcontent', import.meta.url)), plugins: [...(base.plugins ?? []), { name: 'mktcontent-routes', configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (/^\/m(?:[/?]|$)/.test(request.url ?? '')) request.url = '/design-standard-mktcontent-preview.html' + ((request.url ?? '').includes('?') ? '?' + request.url.split('?')[1] : '');
      next();
    });
  } }] };
});
