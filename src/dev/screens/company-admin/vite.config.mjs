import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import appConfig from '../../../../vite.config.ts';
export default defineConfig(async (env) => {
  if (env.command !== 'serve') throw new Error('Company admin fixtures are serve-only.');
  const base = await (typeof appConfig === 'function' ? appConfig(env) : appConfig);
  return { ...base, cacheDir: base.cacheDir ?? fileURLToPath(new URL('../../../../dist/.vite-company-admin', import.meta.url)) };
});
