import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import appConfig from '../../../../vite.config.ts';
export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('People and plan fixtures are serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  return { ...base, plugins: [...(base.plugins ?? []), { name: 'people-plan-private-routes', configureServer(server) { server.middlewares.use((request, _response, next) => { if (/^\/settings\/(?:plan\/statement|ai-usage\/invoice)\/[^/?]+/.test(request.url ?? '')) request.url = '/design-standard-people-plan-preview.html' + ((request.url ?? '').includes('?') ? '?' + request.url.split('?')[1] : ''); next(); }); } }], cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-people-plan', import.meta.url)) };
});
